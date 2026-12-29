%% The steps of a contract deployment, in the ADR 0011 order: Platform, then for each template a
%% create and the admins' vote. What's done is kept in the manifest, a JSON-ready map, and each
%% transaction's hash is saved before it is posted, so a re-run sends only what's missing and an
%% interrupted run picks up the transaction it was waiting for.
%%
%% Everything that touches a chain comes in as functions, so the steps are tested without one
%% (deployment_tests.erl):
%%   source(Name)             the SHA-256 of a contract's source
%%   details(Name, Platform)  what else to record about its build (compiler, bytecode hash)
%%   build(Op)                {TxHash, Signed} for {create, Name, Platform | none},
%%                            {propose, Name, Platform, Template} or {approve, Id, Platform}
%%   submit(Signed)           posts it and waits until it's mined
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
create(Name, Platform, Chain = #{source := Source, details := Details}, Manifest) ->
    Path = [<<"contracts">>, Name],
    Sha = Source(Name),
    Wanted = case Platform of
                 none -> #{<<"source_sha256">> => Sha};
                 _ -> #{<<"source_sha256">> => Sha, <<"platform">> => Platform}
             end,
    Old = entry(Path, Manifest),
    Same = maps:with(maps:keys(Wanted), Old) =:= Wanted,
    Name =:= <<"platform">> andalso is_map_key(<<"address">>, Old) andalso not Same
        andalso fail("platform.aes has changed since it was deployed. A new platform needs new templates and "
                     "leaves its open escrows behind, so it's a separate decision (deploy runbook)", []),
    Start = case Same of true -> Old; false -> Wanted end,
    {Entry, Result} = transaction(Path, <<"tx">>, {create, Name, Platform}, Start, Chain, Manifest),
    Done = Entry#{<<"address">> => maps:get(contract, Result), <<"height">> => maps:get(height, Result)},
    keep(Path, maps:merge(Details(Name, Platform), Done), Chain, Manifest).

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

%% Finds the entry's transaction, or sends it. One the chain doesn't know is sent again only if
%% its step never finished; a finished step that's missing means the wrong node or a fork that
%% dropped it, and sending more would build on the wrong thing.
transaction(Path, Key, Op, Entry, Chain = #{build := Build, submit := Submit, find := Find}, Manifest) ->
    Known = case Entry of
                #{Key := Hash} -> Find(Hash);
                _ -> missing
            end,
    case Known of
        missing when is_map_key(<<"height">>, Entry) ->
            fail("~ts was finished, but this node doesn't know its transaction ~ts: is it the right node?",
                 [lists:join("/", Path), maps:get(Key, Entry, <<"(none)">>)]);
        missing ->
            {New, Signed} = Build(Op),
            Sent = Entry#{Key => New},
            keep(Path, Sent, Chain, Manifest),
            Submit(Signed),
            {Sent, succeeded(Path, Op, New, Find(New), Chain, Manifest)};
        Result ->
            {Entry, succeeded(Path, Op, maps:get(Key, Entry), Result, Chain, Manifest)}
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
