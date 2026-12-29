%% The steps of a contract deployment, in the ADR 0011 order: Platform, then for each template a
%% create and the admins' vote. What's done is kept in the manifest, a JSON-ready map. Each signed
%% transaction is saved before it is posted, so a re-run sends only what's missing, and an
%% interrupted run finds or re-sends the very transaction it was waiting for.
%%
%% Everything that touches a chain comes in as functions, so the steps are tested without one
%% (deployment_tests.erl):
%%   source(Name)             the SHA-256 of a contract's source
%%   build(Op)                {TxHash, Signed, TTL, Details} for {create, Name, Platform | none},
%%                            {propose, Name, Platform, Template} or {approve, Id, Platform}
%%                            Details is what to record about the build (compiler, bytecode)
%%   submit(Signed)           posts it and waits until it's mined
%%   expired(TTL)             whether a transaction with this TTL can no longer be mined
%%   find(TxHash)             a mined transaction's result, as #{ok, contract, value, height, reason},
%%                            or missing
%%   save(Manifest)           keeps the manifest
-module(deployment).

-export([run/2, templates/0]).

templates() -> [<<"quote-request">>, <<"shipment-escrow">>].

run(Chain, Manifest) ->
    WithPlatform = create(<<"platform">>, none, Chain, Manifest),
    Platform = address(<<"platform">>, WithPlatform),
    lists:foldl(fun(Name, M) -> vote(Name, Platform, Chain, create(Name, Platform, Chain, M)) end,
                WithPlatform, templates()).

address(Name, Manifest) -> maps:get(<<"address">>, entry([<<"contracts">>, Name], Manifest)).

%% A platform is never replaced here: its live escrows would be left on the old one, and every
%% service follows its address. A changed template is deployed and voted in again; escrows
%% already booked keep the code they started with (ADR 0011).
create(Name, Platform, Chain = #{source := Source}, Manifest) ->
    Path = [<<"contracts">>, Name],
    Sha = Source(Name),
    Wanted = case Platform of
                 none -> #{<<"source_sha256">> => Sha};
                 _ -> #{<<"source_sha256">> => Sha, <<"platform">> => Platform}
             end,
    Old = entry(Path, Manifest),
    Same = maps:with(maps:keys(Wanted), Old) =:= Wanted,
    %% Even an unfinished one: its transaction may be mined already, or still could be.
    Name =:= <<"platform">> andalso is_map_key(<<"tx">>, Old) andalso not Same
        andalso fail("platform.aes has changed since this deployment started. A new platform needs new templates and "
                     "leaves its open escrows behind, so it's a separate decision (deploy runbook)", []),
    Start = case Same of true -> Old; false -> Wanted end,
    {Entry, Result} = transaction(Path, <<"tx">>, {create, Name, Platform}, Start, Chain, Manifest),
    Done = Entry#{<<"address">> => maps:get(contract, Result), <<"height">> => maps:get(height, Result)},
    keep(Path, Done, Chain, Manifest).

vote(Name, Platform, Chain, Manifest) ->
    Path = [<<"votes">>, Name],
    Wanted = #{<<"platform">> => Platform, <<"template">> => address(Name, Manifest)},
    Old = entry(Path, Manifest),
    Start = case maps:with(maps:keys(Wanted), Old) =:= Wanted of true -> Old; false -> Wanted end,
    {Proposed, #{value := Id}} =
        transaction(Path, <<"propose_tx">>, {propose, Name, Platform, maps:get(<<"template">>, Wanted)},
                    Start, Chain, Manifest),
    WithId = Proposed#{<<"proposal">> => Id},
    {Approved, #{height := Height}} =
        transaction(Path, <<"approve_tx">>, {approve, Id, Platform}, WithId, Chain, Manifest),
    keep(Path, Approved#{<<"height">> => Height}, Chain, Manifest).

%% Finds the entry's transaction, or sends it. A finished step whose transaction is missing means
%% the wrong node or a fork that dropped it, and sending more would build on the wrong thing.
%%
%% An unfinished one may still be waiting where this node can't see it. So the same signed
%% transaction is posted again, which can't take effect twice, and a new one is made only once the
%% old one has expired.
transaction(Path, Key, Op, Entry, Chain = #{find := Find}, Manifest) ->
    %% Asked before looking the transaction up: one that has expired by now is either found or can
    %% never be mined, but one that expires after the look-up may have been mined in between.
    Resend = waiting(Key, Entry, Chain),
    Known = case Entry of
                #{Key := Recorded} -> Find(Recorded);
                _ -> missing
            end,
    case Known of
        missing when is_map_key(<<"height">>, Entry) ->
            fail("~ts was finished, but this node doesn't know its transaction ~ts: is it the right node?",
                 [lists:join("/", Path), maps:get(Key, Entry, <<"(none)">>)]);
        missing ->
            {New, Sent} = send(Resend, Path, Key, Op, Entry, Chain, Manifest),
            {settled(New, Sent), succeeded(Path, Op, New, Find(New), Chain, Manifest)};
        Result ->
            Old = maps:get(Key, Entry),
            {settled(Old, Entry), succeeded(Path, Op, Old, Result, Chain, Manifest)}
    end.

%% A mined transaction no longer needs keeping. A vote has two, so only its own is dropped.
settled(Hash, Entry = #{<<"pending">> := #{<<"tx">> := Hash}}) -> maps:remove(<<"pending">>, Entry);
settled(_, Entry) -> Entry.

send(Resend, Path, Key, Op, Entry, Chain = #{build := Build, submit := Submit}, Manifest) ->
    case Resend of
        {true, Signed} ->
            Submit(Signed),
            {maps:get(Key, Entry), Entry};
        false ->
            {Hash, Signed, TTL, Details} = Build(Op),
            Sent = (maps:merge(Entry, Details))#{Key => Hash, <<"pending">> => #{<<"tx">> => Hash, <<"signed">> => Signed, <<"ttl">> => TTL}},
            keep(Path, Sent, Chain, Manifest),
            Submit(Signed),
            {Hash, Sent}
    end.

waiting(Key, Entry, #{expired := Expired}) ->
    case Entry of
        #{Key := Hash, <<"pending">> := #{<<"tx">> := Hash, <<"signed">> := Signed, <<"ttl">> := TTL}} ->
            not Expired(TTL) andalso {true, Signed};
        _ -> false
    end.

%% A step the contract rejected starts afresh on the next run: a vote needs a new proposal, as the
%% old one may have expired.
succeeded(_, _, _, Result = #{ok := true}, _, _) -> Result;
succeeded([Section, Name], Op, Hash, #{reason := Why}, #{save := Save}, Manifest) ->
    Save(Manifest#{Section => maps:remove(Name, maps:get(Section, Manifest, #{}))}),
    fail("~p failed on the chain: ~ts (~ts)", [Op, Why, Hash]);
succeeded(_, Op, Hash, missing, _, _) ->
    fail("~p was sent, but the node doesn't return it (~ts): run this again", [Op, Hash]).

entry([Section, Name], Manifest) -> maps:get(Name, maps:get(Section, Manifest, #{}), #{}).

keep([Section, Name], Entry, #{save := Save}, Manifest) ->
    New = Manifest#{Section => (maps:get(Section, Manifest, #{}))#{Name => Entry}},
    New =:= Manifest orelse Save(New),
    New.

-spec fail(string(), [term()]) -> no_return().
fail(Format, Args) -> throw({fail, io_lib:format(Format, Args)}).
