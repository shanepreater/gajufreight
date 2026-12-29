#!/usr/bin/env escript
%% Deploys the contracts to a network, or finishes a deployment that stopped (#71, ADR 0011).
%% How to use it: docs/runbooks/deploy-contracts.md.
%%
%%   escript contracts/tools/deploy.escript [options]
%%
%%   --network NAME    contracts/networks/NAME.json (default testnet, the only one it accepts:
%%                     mainnet admins sign over GRIDS, so no mainnet key is ever in a script)
%%   --node HOST:PORT  the node to use (default the network's node_url)
%%   --keys FILE       the throwaway admin and treasury keys, created if missing
%%                     (default gaju-private/testnet-platform.json, never committed) and funded
%%                     from the public faucet
%%   --libs DIR|zx     a build-toolchain.sh build, or the zx packages (default zx)
%%
%% It records everything in contracts/deployments/NAME.json, and the platform's address in
%% contracts/networks/NAME.json, which build.escript and the tx-builder read. Running it again
%% sends only what's missing. Run one at a time. The steps themselves are in deployment.erl.
-mode(compile).

-define(GAS, 1000000).
-define(GAS_PRICE, 1000000000).
%% Three creates and four votes cost far less; the node checks a caller can cover each gas limit.
-define(MIN_BALANCE, 100000000000000000).  % 0.1 Gaju
%% Blocks a transaction stays valid, about an hour: a lost one can be replaced only after that.
-define(VALID_FOR, 20).
-define(ADMINS, 3).
-define(QUORUM, 2).

main(Args) ->
    Opts = options(Args, #{network => "testnet", libs => "zx", node => default,
                           keys => filename:join([root(), "gaju-private", "testnet-platform.json"])}),
    [load(M) || M <- [chain_tx, deployment, faucet]],
    ok = chain_tx:load_libs(maps:get(libs, Opts)),
    try deploy(Opts)
    catch throw:{fail, Why} -> abort("~ts", [Why])
    end.

deploy(Opts = #{network := Network}) ->
    ConfigFile = path(["networks", Network ++ ".json"]),
    Config = #{<<"network_id">> := NetworkId, <<"node_url">> := Url} = read_json(ConfigFile),
    NetworkId =:= <<"groot.testnet">>
        orelse abort("~ts is not a test network: its admins sign deployments over GRIDS", [NetworkId]),
    #{host := Host, port := Port} = uri_string:parse(Url),
    Node = case maps:get(node, Opts) of
               default -> lists:flatten(io_lib:format("~ts:~b", [Host, Port]));
               Chosen -> Chosen
           end,
    Actual = case chain_tx:connect(Node) of
                 {ok, Id} -> Id;
                 {error, Down} -> abort("~s isn't answering (~p): try another with --node", [Node, Down])
             end,
    list_to_binary(Actual) =:= NetworkId orelse abort("~s is on ~s, not ~ts", [Node, Actual, NetworkId]),
    ManifestFile = path(["deployments", Network ++ ".json"]),
    KeyFile = maps:get(keys, Opts),
    case {filelib:is_regular(KeyFile), filelib:is_regular(ManifestFile)} of
        {true, _} -> ok;
        {false, false} -> create_keys(KeyFile);
        {false, true} -> abort("~s has the platform already, but its admin keys aren't in ~s: pass them with --keys",
                               [ManifestFile, KeyFile])
    end,
    Keys = #{admins := Admins, treasury := Treasury} = keys(KeyFile),
    Terms = #{<<"network_id">> => NetworkId, <<"treasury">> => list_to_binary(Treasury), <<"quorum">> => ?QUORUM,
              <<"admins">> => [list_to_binary(A) || {A, _} <- Admins]},
    Before = case filelib:is_regular(ManifestFile) of true -> read_json(ManifestFile); false -> Terms end,
    maps:with(maps:keys(Terms), Before) =:= Terms
        orelse abort("~s was deployed with other admin keys than ~s", [ManifestFile, KeyFile]),

    Manifest = deployment:run(chain(Keys, Actual, ManifestFile), Before),
    #{<<"contracts">> := #{<<"platform">> := #{<<"address">> := Contract}}} = Manifest,
    %% An `address` in Sophia source is written in account form, even for a contract.
    Platform = list_to_binary(chain_tx:account_form(binary_to_list(Contract))),
    maps:get(<<"platform_address">>, Config) =:= Platform
        orelse write_json(ConfigFile, Config#{<<"platform_address">> := Platform}),
    in_use(Manifest, Keys),
    io:format("deployed on ~ts; Platform is ~ts~nmanifest: ~s~n", [NetworkId, Contract, ManifestFile]).

%% ---- keys -----------------------------------------------------------------------

%% Testnet only, so the keys are made here. On mainnet each admin holds their own.
create_keys(File) ->
    Seed = fun() -> binary:encode_hex(crypto:strong_rand_bytes(32), lowercase) end,
    write_json(File, #{<<"network">> => <<"groot.testnet">>,
                       <<"purpose">> => <<"Throwaway Platform admins and treasury (decision log #36)">>,
                       <<"admin_seeds_hex">> => [Seed() || _ <- lists:seq(1, ?ADMINS)],
                       <<"treasury_seed_hex">> => Seed()}, 8#600),
    io:format("created throwaway keys in ~s~n", [File]).

%% The file's contents never reach an error message.
keys(File) ->
    try
        #{<<"admin_seeds_hex">> := Seeds, <<"treasury_seed_hex">> := TreasurySeed} = read_json(File),
        Pair = fun(Hex) -> chain_tx:keypair(binary:decode_hex(Hex)) end,
        #{admins => [Pair(S) || S <- Seeds], treasury => element(1, Pair(TreasurySeed))}
    catch
        _:_ -> abort("~s isn't a platform key file", [File])
    end.

%% Tops an admin up from the public faucet when it can't cover its gas.
funded(Admin = {Address, _}) ->
    Enough = fun() -> chain_tx:balance(Address) >= ?MIN_BALANCE end,
    Enough() orelse begin
        io:format("funding ~s from the faucet (testnet can go 20 minutes without a block)~n", [Address]),
        ok = faucet:fund(Admin),
        Paid = chain_tx:retry(fun() -> case Enough() of true -> {done, true}; false -> {again, false} end end, 240, 5000),
        Paid orelse abort("the faucet's payment to ~s hasn't arrived after 20 minutes: run this again", [Address])
    end.

%% ---- the chain, for deployment.erl ------------------------------------------------

chain(Keys, Network, ManifestFile) ->
    #{source => fun(Name) -> sha256(source(Name)) end,
      build => fun(Op) ->
                   io:format("~ts~n", [describe(Op)]),
                   Signer = {Address, Secret} = signer(Op, Keys),
                   funded(Signer),
                   {Nonce, TTL} = chain_tx:nonce_ttl(Address, ?VALID_FOR),
                   {ok, Tx} = unsigned(Op, Address, Nonce, TTL, Keys),
                   Signed = iolist_to_binary(hz:sign_tx(Tx, Secret, Network)),
                   {list_to_binary(chain_tx:tx_hash(Signed)), Signed, TTL, details(Op)}
               end,
      submit => fun chain_tx:submit/1,
      expired => fun chain_tx:expired/1,
      find => fun find/1,
      save => fun(Manifest) -> write_json(ManifestFile, Manifest) end}.

describe({create, Name, _}) -> ["deploying ", Name];
describe({propose, Name, _, Address}) -> ["proposing ", Name, " template ", Address];
describe({approve, Id, _}) -> io_lib:format("approving proposal ~b", [Id]).

%% The first admin deploys and proposes, the second approves.
signer({approve, _, _}, #{admins := [_, Admin | _]}) -> Admin;
signer(_, #{admins := [Admin | _]}) -> Admin.

unsigned({create, Name, Platform}, Deployer, Nonce, TTL, #{admins := Admins, treasury := Treasury}) ->
    Args = init_args(Name, Platform, Deployer, [A || {A, _} <- Admins], Treasury),
    hz:contract_create_built(Deployer, Nonce, ?GAS, ?GAS_PRICE, 0, TTL, compile(Name, Platform), {sophia, Args});
unsigned({propose, Name, Platform, Template}, Admin, Nonce, TTL, _) ->
    Change = #{<<"quote-request">> => "SetQuoteTemplate", <<"shipment-escrow">> => "SetEscrowTemplate"},
    platform_call(Admin, Nonce, TTL, Platform, "propose",
                  [maps:get(Name, Change) ++ "(" ++ chain_tx:account_form(binary_to_list(Template)) ++ ")"]);
unsigned({approve, Id, Platform}, Admin, Nonce, TTL, _) ->
    platform_call(Admin, Nonce, TTL, Platform, "approve", [integer_to_list(Id)]).

platform_call(Caller, Nonce, TTL, Platform, Fun, Args) ->
    hz:contract_call(Caller, Nonce, ?GAS, ?GAS_PRICE, 0, TTL, platform_aaci(), binary_to_list(Platform), Fun,
                     {sophia, Args}).

%% A template's own arguments are placeholders: the escrow template is inert and the quote
%% template isn't registered with the platform (decision log #34).
init_args(<<"platform">>, _, _, Admins, Treasury) ->
    ["[" ++ lists:append(lists:join(", ", Admins)) ++ "]", integer_to_list(?QUORUM), Treasury];
init_args(<<"quote-request">>, _, Deployer, [_, Other | _], Treasury) ->
    [Deployer, "[" ++ Other ++ "]", zero_hash(), consignment(), dispute(Other), "1", "None",
     "{fee_bps = 0, min_fee = 0, bond_bps = 0, confirm_window = 1, arbiter_fee_bps = 0, "
     "min_arbiter_fee = 0, deposit_window = 1, treasury = " ++ Treasury ++ "}"];
init_args(<<"shipment-escrow">>, Platform, Deployer, _, _) ->
    [Deployer, binary_to_list(Platform), zero_hash(), "None", "0", "0", "0"].

zero_hash() -> "#" ++ lists:duplicate(64, $0).
consignment() ->
    "{units = [{count = 1, length_mm = 1, width_mm = 1, height_mm = 1, weight_g = 1}], "
    "origin = \"ZZZZZ\", destination = \"ZZZZZ\", incoterm = \"EXW\", deliver_by = None}".
dispute(Arbiter) -> "{panel = [" ++ Arbiter ++ "], quorum = 1, window = 1, fallback = 50, challenge = 1}".

find(Hash) ->
    case chain_tx:lookup(binary_to_list(Hash)) of
        missing -> missing;
        {Height, #{"return_type" := "ok", "return_value" := Value} = CI} ->
            #{ok => true, height => Height, value => chain_tx:fate_value(Value),
              contract => list_to_binary(maps:get("contract_id", CI, ""))};
        {Height, #{"return_value" := Value}} ->
            #{ok => false, height => Height, reason => chain_tx:reason(Value)}
    end.

%% A request with an empty panel passes the platform's own checks and is refused by the quote it
%% clones, so BAD_QUORUM shows the voted quote template works. The escrow template can't be tried
%% without a booking: its evidence is the mined vote. A dry run: nothing is sent.
in_use(#{<<"contracts">> := #{<<"platform">> := #{<<"address">> := Platform}}}, #{admins := [{Other, _} | _]}) ->
    {Nobody, _} = chain_tx:keypair(<<0:256>>),
    {ok, Tx} = platform_call(Nobody, 1, 0, Platform, "new_quote",
                             ["[" ++ Other ++ "]", zero_hash(), consignment(), dispute(""), "None"]),
    case chain_tx:dry_run(Tx, Nobody) of
        #{"return_type" := "revert", "return_value" := Value} ->
            case chain_tx:reason(Value) of
                "BAD_QUORUM" -> io:format("the platform answers and clones quotes~n");
                Why -> abort("the platform refused a test request with ~ts, not BAD_QUORUM", [Why])
            end;
        Unexpected -> abort("the platform accepted a request with no arbiters: ~p", [Unexpected])
    end.

%% ---- contracts ------------------------------------------------------------------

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

details({create, Name, Platform}) ->
    #{byte_code := Bytecode, compiler_version := Version} = compile(Name, Platform),
    #{<<"compiler">> => iolist_to_binary(["sophia ", Version]), <<"bytecode_sha256">> => sha256(Bytecode)};
details(_) -> #{}.

platform_aaci() -> hz_aaci:prepare(maps:get(aci, compile(<<"platform">>, none))).

sha256(Bin) -> binary:encode_hex(crypto:hash(sha256, Bin), lowercase).

%% ---- files and options ------------------------------------------------------------

root() -> filename:dirname(filename:dirname(filename:dirname(filename:absname(escript:script_name())))).

path(Parts) -> filename:join([root(), "contracts" | Parts]).

load(Module) ->
    {ok, Module, Beam} = compile:file(path(["tools", atom_to_list(Module)]), [binary]),
    {module, Module} = code:load_binary(Module, atom_to_list(Module), Beam).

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

options([], Opts) -> Opts;
options(["--network", N | R], O) -> options(R, O#{network := N});
options(["--node", N | R], O) -> options(R, O#{node := N});
options(["--keys", F | R], O) -> options(R, O#{keys := F});
options(["--libs", L | R], O) -> options(R, O#{libs := L});
options([Other | _], _) -> abort("unknown option ~s (see the top of this script)", [Other]).

abort(Format, Args) ->
    io:format(standard_error, Format ++ "~n", Args),
    halt(1).
