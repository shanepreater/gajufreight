%% Working a deployed Platform on testnet with the throwaway admin keys: shared by deploy.escript
%% and setup-demo.escript, which compile and load it as they start.
-module(platform_ops).

-export([connect/2, keys/1, sign/3, create/5, call/6, send/5, view/3, request/3, zero_hash/0,
         source/1, compile/2, read_json/1, write_json/2, write_json/3]).

-define(GAS, 1000000).
-define(GAS_PRICE, 1000000000).
%% Far more than a deployment costs; the node checks a caller can cover each gas limit.
-define(MIN_BALANCE, 100000000000000000).  % 0.1 Gaju
%% Blocks a transaction stays valid, about an hour: a lost one can be replaced only after that.
-define(VALID_FOR, 20).

%% The network's settings file, its contents and its id as the node gives it. Test networks only:
%% mainnet admins sign over GRIDS, so no mainnet key is ever in a script.
connect(Network, ChosenNode) ->
    ConfigFile = path(["networks", Network ++ ".json"]),
    Config = #{<<"network_id">> := NetworkId, <<"node_url">> := Url} = read_json(ConfigFile),
    NetworkId =:= <<"groot.testnet">>
        orelse abort("~ts is not a test network: its admins sign over GRIDS", [NetworkId]),
    #{host := Host, port := Port} = uri_string:parse(Url),
    Node = case ChosenNode of
               default -> lists:flatten(io_lib:format("~ts:~b", [Host, Port]));
               Chosen -> Chosen
           end,
    Actual = case chain_tx:connect(Node) of
                 {ok, Id} -> Id;
                 {error, Down} -> abort("~s isn't answering (~p): try another with --node", [Node, Down])
             end,
    list_to_binary(Actual) =:= NetworkId orelse abort("~s is on ~s, not ~ts", [Node, Actual, NetworkId]),
    {ConfigFile, Config, Actual}.

%% The file's contents never reach an error message.
keys(File) ->
    try
        #{<<"admin_seeds_hex">> := Seeds, <<"treasury_seed_hex">> := TreasurySeed} = read_json(File),
        Pair = fun(Hex) -> chain_tx:keypair(binary:decode_hex(Hex)) end,
        #{admins => [Pair(S) || S <- Seeds], treasury => element(1, Pair(TreasurySeed))}
    catch
        _:_ -> abort("~s isn't a platform key file", [File])
    end.

%% Signs what Unsigned(Address, Nonce, TTL) builds, funding the signer first if need be.
sign(Signer = {Address, Secret}, Network, Unsigned) ->
    funded(Signer),
    {Nonce, TTL} = chain_tx:nonce_ttl(Address, ?VALID_FOR),
    {ok, Tx} = Unsigned(Address, Nonce, TTL),
    Signed = iolist_to_binary(hz:sign_tx(Tx, Secret, Network)),
    {list_to_binary(chain_tx:tx_hash(Signed)), Signed, TTL}.

create(Creator, Nonce, TTL, Compiled, Args) ->
    hz:contract_create_built(Creator, Nonce, ?GAS, ?GAS_PRICE, 0, TTL, Compiled, {sophia, Args}).

call(Caller, Nonce, TTL, Platform, Fun, Args) ->
    AACI = hz_aaci:prepare(maps:get(aci, compile(<<"platform">>, none))),
    hz:contract_call(Caller, Nonce, ?GAS, ?GAS_PRICE, 0, TTL, AACI, binary_to_list(Platform), Fun, {sophia, Args}).

%% Calls the platform, waits until it's mined, and returns the result.
send(Signer, Network, Platform, Fun, Args) ->
    {_, Signed, _} = sign(Signer, Network, fun(Address, Nonce, TTL) ->
                                                call(Address, Nonce, TTL, Platform, Fun, Args)
                                            end),
    {_, CallInfo} = chain_tx:lookup(chain_tx:submit(Signed)),
    case result(CallInfo) of
        {ok, Value} -> Value;
        {_, Why} -> abort("~s failed on the chain: ~ts", [Fun, Why])
    end.

%% What a call would return now, as {ok, Value} or {revert | error, Reason}. Nothing is sent.
view(Platform, Fun, Args) ->
    %% A new account each time: the node refuses a dry run from one that has sent anything.
    {Nobody, _} = chain_tx:keypair(crypto:strong_rand_bytes(32)),
    {ok, Tx} = call(Nobody, 1, 0, Platform, Fun, Args),
    result(chain_tx:dry_run(Tx, Nobody)).

result(#{"return_type" := "ok", "return_value" := Value}) -> {ok, chain_tx:fate_value(Value)};
result(#{"return_type" := "revert", "return_value" := Value}) -> {revert, chain_tx:reason(Value)};
result(#{"return_value" := Value}) -> {error, chain_tx:reason(Value)}.

%% A smallest valid quote request's arguments, for templates and test calls.
request(Invited, Panel, Quorum) ->
    [list([Invited]), zero_hash(),
     "{units = [{count = 1, length_mm = 1, width_mm = 1, height_mm = 1, weight_g = 1}], "
     "origin = \"ZZZZZ\", destination = \"ZZZZZ\", incoterm = \"EXW\", deliver_by = None}",
     "{panel = " ++ list(Panel) ++ ", quorum = " ++ integer_to_list(Quorum) ++
         ", window = 1, fallback = 50, challenge = 1}",
     "None"].

list(Items) -> "[" ++ lists:append(lists:join(", ", Items)) ++ "]".

zero_hash() -> "#" ++ lists:duplicate(64, $0).

%% Tops an admin up from the public faucet when it can't cover its gas.
funded(Admin = {Address, _}) ->
    Enough = fun() -> chain_tx:balance(Address) >= ?MIN_BALANCE end,
    Enough() orelse begin
        io:format("funding ~s from the faucet (testnet can go 20 minutes without a block)~n", [Address]),
        ok = faucet:fund(Admin),
        Paid = chain_tx:retry(fun() -> case Enough() of true -> {done, true}; false -> {again, false} end end, 240, 5000),
        Paid orelse abort("the faucet's payment to ~s hasn't arrived after 20 minutes: run this again", [Address])
    end.

%% ---- contracts and files ----------------------------------------------------------

source(Name) ->
    {ok, Bin} = file:read_file(path(["src", binary_to_list(Name) ++ ".aes"])),
    Bin.

compile(Name, Platform) ->
    Source = case Platform of
                 none -> source(Name);
                 _ -> binary:replace(source(Name), <<"PLATFORM_ADDRESS">>,
                                     list_to_binary(chain_tx:account_form(binary_to_list(Platform))), [global])
             end,
    {ok, Compiled} = so_compiler:from_string(binary_to_list(Source), [{aci, json}]),
    Compiled.

read_json(File) ->
    {ok, Bin} = file:read_file(File),
    json:decode(Bin).

%% Written beside the file and renamed, so an interrupted run never leaves half a file. The mode is
%% set before the contents, so keys are never readable by others.
write_json(File, Term) -> write_json(File, Term, 8#644).

write_json(File, Term, Mode) ->
    ok = filelib:ensure_dir(File),
    New = File ++ ".new",
    ok = file:write_file(New, <<>>),
    ok = file:change_mode(New, Mode),
    ok = file:write_file(New, json:format(Term)),
    ok = file:rename(New, File).

root() -> filename:dirname(filename:dirname(filename:dirname(filename:absname(escript:script_name())))).

path(Parts) -> filename:join([root(), "contracts" | Parts]).

-spec abort(string(), [term()]) -> no_return().
abort(Format, Args) -> throw({fail, io_lib:format(Format, Args)}).
