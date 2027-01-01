%%% @doc Starts the tx-builder: reads configuration, connects Hakuzaru to the node, loads
%%% the network's contracts, and serves HTTP on its bind address (localhost by default).
-module(tx_builder_app).
-behaviour(application).

-export([start/2, stop/1, config/1, host_port/1]).

start(_Type, _Args) ->
    ok = apply_env_overrides(),
    {Host, Port} = config(node),
    ok = hz:chain_nodes([{Host, Port}]),
    ok = tx_builder_contracts:load(config(contracts_dir)),
    {ok, Bind} = inet:parse_address(config(bind)),
    {ok, Httpd} = inets:start(httpd, [{port, config(port)},
                                      {bind_address, Bind},
                                      {server_name, "tx-builder"},
                                      {server_root, "."},
                                      {document_root, "."},
                                      {modules, [tx_builder_http]}]),
    logger:notice("tx-builder on ~s:~b, node ~s:~b", [config(bind), config(port), Host, Port]),
    {ok, Sup} = tx_builder_sup:start_link(),
    {ok, Sup, Httpd}.

%% The listener isn't under the supervisor, so stop it here, or a restart can't bind.
stop(Httpd) ->
    inets:stop(httpd, Httpd).

config(Key) ->
    {ok, Value} = application:get_env(tx_builder, Key),
    Value.

%% Environment variables, when set, replace the application defaults.
apply_env_overrides() ->
    Overrides = [{"TX_BUILDER_PORT", port, fun list_to_integer/1},
                 {"TX_BUILDER_BIND", bind, fun(Address) -> Address end},
                 {"TX_BUILDER_NODE", node, fun host_port/1},
                 {"TX_BUILDER_CONTRACTS", contracts_dir, fun(Dir) -> Dir end},
                 {"TX_BUILDER_FIXED_CHARGE_GAS", fixed_charge_gas, fun list_to_integer/1},
                 {"TX_BUILDER_CREATE_BASE_GAS", create_base_gas, fun list_to_integer/1},
                 {"TX_BUILDER_CREATE_GAS_PER_KB", create_gas_per_kb, fun list_to_integer/1}],
    [application:set_env(tx_builder, Key, Parse(Value))
     || {Var, Key, Parse} <- Overrides, (Value = os:getenv(Var)) =/= false],
    ok.

%% HOST:PORT, or the http://HOST:PORT/v3 our other services are set with. Hakuzaru
%% speaks plain HTTP only, so an https address is refused.
host_port("http://" ++ Url) ->
    host_port(hd(string:split(Url, "/")));
host_port(HostPort) ->
    case re:run(HostPort, "^([^/:]+):([0-9]+)$", [{capture, all_but_first, list}]) of
        {match, [Host, Port]} -> {Host, list_to_integer(Port)};
        nomatch -> error({bad_node_address, HostPort, "expected HOST:PORT or http://HOST:PORT"})
    end.
