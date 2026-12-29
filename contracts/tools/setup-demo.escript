#!/usr/bin/env escript
%% Makes the deployed testnet Platform ready for bookings (#183): the admins vote in a verifier,
%% which verifies three fictional arbiters. A quote's panel may only name verified arbiters
%% (ADR 0022). How to use it: docs/runbooks/deploy-contracts.md.
%%
%%   escript contracts/tools/setup-demo.escript [options]
%%
%%   --node HOST:PORT  the node to use (default the network's node_url)
%%   --keys FILE       the platform's admin keys (default gaju-private/testnet-platform.json)
%%   --arbiters FILE   the arbiters' throwaway keys and made-up company details, created if
%%                     missing (default testnet-arbiters.json beside the --keys file, never
%%                     committed)
%%   --libs DIR|zx     a build-toolchain.sh build, or the zx packages (default zx)
%%
%% What's done is read from the chain, so running it again sends only what's missing. Doing a
%% step twice would be harmless: it sets the same verifier, or renews the same verification.
-mode(compile).

-define(DAY, 480).                    % key blocks
-define(VERIFIED_FOR, 365 * ?DAY).
-define(QUORUM, 2).

main(Args) ->
    Given = options(Args, #{libs => "zx", node => default,
                            keys => filename:join([root(), "gaju-private", "testnet-platform.json"])}),
    %% Beside the keys, so a new worktree given only --keys doesn't make a second set of arbiters.
    Beside = filename:join(filename:dirname(maps:get(keys, Given)), "testnet-arbiters.json"),
    Opts = maps:merge(#{arbiters => Beside}, Given),
    [load(M) || M <- [chain_tx, platform_ops, faucet, demo_arbiters]],
    ok = chain_tx:load_libs(maps:get(libs, Opts)),
    try setup(Opts)
    catch throw:{fail, Why} -> abort("~ts", [Why])
    end.

setup(Opts) ->
    {_, _, Network} = platform_ops:connect("testnet", maps:get(node, Opts)),
    #{<<"contracts">> := #{<<"platform">> := #{<<"address">> := Platform}}, <<"admins">> := Expected} =
        platform_ops:read_json(filename:join([root(), "contracts", "deployments", "testnet.json"])),
    #{admins := Admins = [Verifier, Approver | _]} = platform_ops:keys(maps:get(keys, Opts)),
    [list_to_binary(A) || {A, _} <- Admins] =:= Expected
        orelse abort("~s doesn't hold this platform's admin keys", [maps:get(keys, Opts)]),

    verifier(Verifier, Approver, Network, Platform),
    Arbiters = arbiters(maps:get(arbiters, Opts)),
    [verified(A, Verifier, Network, Platform) || A <- Arbiters],

    %% The real check: the platform would clone a quote whose panel is these arbiters.
    {Invited, _} = Verifier,
    case platform_ops:view(Platform, "new_quote", platform_ops:request(Invited, [A || #{address := A} <- Arbiters], ?QUORUM)) of
        {ok, _} -> io:format("ready: the platform accepts a quote request naming these arbiters~n");
        Refused -> abort("the platform refused a quote request naming the arbiters: ~p", [Refused])
    end.

%% The verifier is an admin's wallet (ADR 0019), here the first admin's.
verifier(Verifier = {Address, _}, Approver, Network, Platform) ->
    Wanted = {address, public_key(Address)},
    Now = fun() -> platform_ops:view(Platform, "verifier", []) end,
    IsSet = fun({ok, {variant, [0, 1], 1, {Who}}}) -> Who =:= Wanted; (_) -> false end,
    case IsSet(Now()) of
        true -> io:format("verifier: already ~s~n", [Address]);
        false ->
            io:format("verifier: voting in ~s~n", [Address]),
            Id = platform_ops:send(Verifier, Network, Platform, "propose", ["SetVerifier(" ++ Address ++ ")"]),
            _ = platform_ops:send(Approver, Network, Platform, "approve", [integer_to_list(Id)]),
            IsSet(Now()) orelse abort("the vote was mined, but the verifier isn't set", [])
    end.

verified(Arbiter = #{address := Address, name := Name}, Verifier, Network, Platform) ->
    Chain = #{view => fun(Fun, Args) -> platform_ops:view(Platform, Fun, Args) end,
              height => fun() -> {ok, Height} = chain_tx:ask(fun hz:top_height/0), Height end,
              verify => fun(Args) ->
                            io:format("arbiter: verifying ~ts, ~s~n", [Name, Address]),
                            platform_ops:send(Verifier, Network, Platform, "verify", Args)
                        end},
    case demo_arbiters:ensure(Arbiter, ?VERIFIED_FOR, Chain) of
        already -> io:format("arbiter: ~ts is already verified~n", [Name]);
        verified -> ok
    end.

%% ---- the arbiters -----------------------------------------------------------------

arbiters(File) ->
    filelib:is_regular(File) orelse begin
        platform_ops:write_json(File, demo_arbiters:new(fun() -> crypto:strong_rand_bytes(32) end), 8#600),
        io:format("created throwaway arbiters in ~s~n", [File])
    end,
    Contents = try platform_ops:read_json(File) catch _:_ -> unreadable end,
    case demo_arbiters:parse(Contents) of
        {ok, Arbiters} -> [A#{address => element(1, chain_tx:keypair(Seed)), commitment => commitment(A)}
                           || A = #{seed := Seed} <- Arbiters];
        error -> abort("~s must hold three complete arbiters", [File])
    end.

%% blake2b of the FATE tuple, as the contract hashes it (ADR 0019).
commitment(#{name := Name, country := Country, number := Number, salt := Salt}) ->
    {ok, Hash} = eblake2:blake2b(32, gmb_fate_encoding:serialize({tuple, {Name, Country, Number, {bytes, Salt}}})),
    Hash.

public_key(Address) ->
    {account_pubkey, Key} = gmser_api_encoder:decode(list_to_binary(Address)),
    Key.

%% ---- files and options ------------------------------------------------------------

root() -> filename:dirname(filename:dirname(filename:dirname(filename:absname(escript:script_name())))).

load(Module) ->
    {ok, Module, Beam} = compile:file(filename:join([root(), "contracts", "tools", atom_to_list(Module)]), [binary]),
    {module, Module} = code:load_binary(Module, atom_to_list(Module), Beam).

options([], Opts) -> Opts;
options(["--node", N | R], O) -> options(R, O#{node := N});
options(["--keys", F | R], O) -> options(R, O#{keys := F});
options(["--arbiters", F | R], O) -> options(R, O#{arbiters => F});
options(["--libs", L | R], O) -> options(R, O#{libs := L});
options([Other | _], _) -> abort("unknown option ~s (see the top of this script)", [Other]).

abort(Format, Args) ->
    io:format(standard_error, Format ++ "~n", Args),
    halt(1).
