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

-define(ADMINS, 3).
-define(QUORUM, 2).

main(Args) ->
    Opts = options(Args, #{network => "testnet", libs => "zx", node => default,
                           keys => filename:join([root(), "gaju-private", "testnet-platform.json"])}),
    [load(M) || M <- [chain_tx, platform_ops, deployment, faucet]],
    ok = chain_tx:load_libs(maps:get(libs, Opts)),
    try deploy(Opts)
    catch throw:{fail, Why} -> abort("~ts", [Why])
    end.

deploy(Opts = #{network := Network}) ->
    {ConfigFile, Config = #{<<"network_id">> := NetworkId}, Actual} = platform_ops:connect(Network, maps:get(node, Opts)),
    ManifestFile = path(["deployments", Network ++ ".json"]),
    KeyFile = maps:get(keys, Opts),
    case {filelib:is_regular(KeyFile), filelib:is_regular(ManifestFile)} of
        {true, _} -> ok;
        {false, false} -> create_keys(KeyFile);
        {false, true} -> abort("~s has the platform already, but its admin keys aren't in ~s: pass them with --keys",
                               [ManifestFile, KeyFile])
    end,
    Keys = #{admins := Admins, treasury := Treasury} = platform_ops:keys(KeyFile),
    Terms = #{<<"network_id">> => NetworkId, <<"treasury">> => list_to_binary(Treasury), <<"quorum">> => ?QUORUM,
              <<"admins">> => [list_to_binary(A) || {A, _} <- Admins]},
    Before = case filelib:is_regular(ManifestFile) of true -> platform_ops:read_json(ManifestFile); false -> Terms end,
    maps:with(maps:keys(Terms), Before) =:= Terms
        orelse abort("~s was deployed with other admin keys than ~s", [ManifestFile, KeyFile]),

    Manifest = deployment:run(chain(Keys, Actual, ManifestFile), Before),
    #{<<"contracts">> := #{<<"platform">> := #{<<"address">> := Contract}}} = Manifest,
    %% An `address` in Sophia source is written in account form, even for a contract.
    Platform = list_to_binary(chain_tx:account_form(binary_to_list(Contract))),
    maps:get(<<"platform_address">>, Config) =:= Platform
        orelse platform_ops:write_json(ConfigFile, Config#{<<"platform_address">> := Platform}),
    in_use(Manifest, Keys),
    io:format("deployed on ~ts; Platform is ~ts~nmanifest: ~s~n", [NetworkId, Contract, ManifestFile]).

%% ---- keys -----------------------------------------------------------------------

%% Testnet only, so the keys are made here. On mainnet each admin holds their own.
create_keys(File) ->
    Seed = fun() -> binary:encode_hex(crypto:strong_rand_bytes(32), lowercase) end,
    platform_ops:write_json(File, #{<<"network">> => <<"groot.testnet">>,
                       <<"purpose">> => <<"Throwaway Platform admins and treasury (decision log #36)">>,
                       <<"admin_seeds_hex">> => [Seed() || _ <- lists:seq(1, ?ADMINS)],
                       <<"treasury_seed_hex">> => Seed()}, 8#600),
    io:format("created throwaway keys in ~s~n", [File]).

%% ---- the chain, for deployment.erl ------------------------------------------------

chain(Keys, Network, ManifestFile) ->
    #{source => fun(Name) -> sha256(platform_ops:source(Name)) end,
      build => fun(Op) ->
                   io:format("~ts~n", [describe(Op)]),
                   {Hash, Signed, TTL} =
                       platform_ops:sign(signer(Op, Keys), Network, fun(Address, Nonce, Until) ->
                           unsigned(Op, Address, Nonce, Until, Keys)
                       end),
                   {Hash, Signed, TTL, details(Op)}
               end,
      submit => fun chain_tx:submit/1,
      expired => fun chain_tx:expired/1,
      find => fun find/1,
      save => fun(Manifest) -> platform_ops:write_json(ManifestFile, Manifest) end}.

describe({create, Name, _}) -> ["deploying ", Name];
describe({propose, Name, _, Address}) -> ["proposing ", Name, " template ", Address];
describe({approve, Id, _}) -> io_lib:format("approving proposal ~b", [Id]).

%% The first admin deploys and proposes, the second approves.
signer({approve, _, _}, #{admins := [_, Admin | _]}) -> Admin;
signer(_, #{admins := [Admin | _]}) -> Admin.

unsigned({create, Name, Platform}, Deployer, Nonce, TTL, #{admins := Admins, treasury := Treasury}) ->
    Args = init_args(Name, Platform, Deployer, [A || {A, _} <- Admins], Treasury),
    platform_ops:create(Deployer, Nonce, TTL, platform_ops:compile(Name, Platform), Args);
unsigned({propose, Name, Platform, Template}, Admin, Nonce, TTL, _) ->
    Change = #{<<"quote-request">> => "SetQuoteTemplate", <<"shipment-escrow">> => "SetEscrowTemplate"},
    platform_ops:call(Admin, Nonce, TTL, Platform, "propose",
                  [maps:get(Name, Change) ++ "(" ++ chain_tx:account_form(binary_to_list(Template)) ++ ")"]);
unsigned({approve, Id, Platform}, Admin, Nonce, TTL, _) ->
    platform_ops:call(Admin, Nonce, TTL, Platform, "approve", [integer_to_list(Id)]).

%% A template's own arguments are placeholders: the escrow template is inert and the quote
%% template isn't registered with the platform (decision log #34).
init_args(<<"platform">>, _, _, Admins, Treasury) ->
    ["[" ++ lists:append(lists:join(", ", Admins)) ++ "]", integer_to_list(?QUORUM), Treasury];
init_args(<<"quote-request">>, _, Deployer, [_, Other | _], Treasury) ->
    %% As for a request, but created directly: with its requester, rounds and fee terms.
    [Invited, Job, Consignment, Dispute, Parent] = platform_ops:request(Other, [Other], 1),
    [Deployer, Invited, Job, Consignment, Dispute, "1", Parent,
     "{fee_bps = 0, min_fee = 0, bond_bps = 0, confirm_window = 1, arbiter_fee_bps = 0, "
     "min_arbiter_fee = 0, deposit_window = 1, treasury = " ++ Treasury ++ "}"];
init_args(<<"shipment-escrow">>, Platform, Deployer, _, _) ->
    [Deployer, binary_to_list(Platform), platform_ops:zero_hash(), "None", "0", "0", "0"].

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
    case platform_ops:view(Platform, "new_quote", platform_ops:request(Other, [], 1)) of
        {revert, "BAD_QUORUM"} -> io:format("the platform answers and clones quotes~n");
        Unexpected -> abort("the platform should have refused a test request with BAD_QUORUM, but: ~p", [Unexpected])
    end.

details({create, Name, Platform}) ->
    #{byte_code := Bytecode, compiler_version := Version} = platform_ops:compile(Name, Platform),
    #{<<"compiler">> => iolist_to_binary(["sophia ", Version]), <<"bytecode_sha256">> => sha256(Bytecode)};
details(_) -> #{}.

sha256(Bin) -> binary:encode_hex(crypto:hash(sha256, Bin), lowercase).

%% ---- files and options ------------------------------------------------------------

root() -> filename:dirname(filename:dirname(filename:dirname(filename:absname(escript:script_name())))).

path(Parts) -> filename:join([root(), "contracts" | Parts]).

load(Module) ->
    {ok, Module, Beam} = compile:file(path(["tools", atom_to_list(Module)]), [binary]),
    {module, Module} = code:load_binary(Module, atom_to_list(Module), Beam).

options([], Opts) -> Opts;
options(["--network", N | R], O) -> options(R, O#{network := N});
options(["--node", N | R], O) -> options(R, O#{node := N});
options(["--keys", F | R], O) -> options(R, O#{keys := F});
options(["--libs", L | R], O) -> options(R, O#{libs := L});
options([Other | _], _) -> abort("unknown option ~s (see the top of this script)", [Other]).

abort(Format, Args) ->
    io:format(standard_error, Format ++ "~n", Args),
    halt(1).
