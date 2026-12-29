%% Funds a throwaway testnet account from the public Groot faucet: it pays 10 test Gaju to an
%% account that signs its message (a GRIDS message request, as a wallet would answer it).
%% Never used with anyone's real key (decision log #36).
-module(faucet).

-export([fund/1]).

-define(HOST, "faucet.testnet.gajumaru.io").
%% The only text this signs, so the faucet can't have a key sign anything else.
-define(MESSAGE, <<"Sign this message and you will get 10 gajus.">>).

fund({Address, Secret}) ->
    {ok, _} = application:ensure_all_started([inets, ssl]),
    Url = request_url(),
    Request = #{<<"payload">> := Message, <<"network_id">> := Network} = json:decode(http(get, {Url, []})),
    {Message, Network} =:= {?MESSAGE, <<"groot.testnet">>}
        orelse throw({fail, io_lib:format("the faucet asked for an unexpected signature: ~p", [Request])}),
    Answer = Request#{<<"public_id">> := list_to_binary(Address),
                      <<"signature">> := base64:encode(hz:sign_message(Message, Secret))},
    _ = http(post, {Url, [], "application/json", iolist_to_binary(json:encode(Answer))}),
    ok.

%% The faucet's page holds a fresh request for a wallet: grids://HOST/1/d/PATH is https://HOST/PATH.
request_url() ->
    case re:run(http(get, {"https://" ++ ?HOST, []}), "grids://" ?HOST "/1/d/([\\w/-]+)",
                [{capture, all_but_first, list}]) of
        {match, [Path]} -> "https://" ++ ?HOST ++ "/" ++ Path;
        nomatch -> throw({fail, "the faucet's page has no request to sign: it may have changed"})
    end.

http(Method, Request) ->
    Tls = [{verify, verify_peer}, {cacerts, public_key:cacerts_get()},
           {customize_hostname_check, [{match_fun, public_key:pkix_verify_hostname_match_fun(https)}]}],
    case httpc:request(Method, Request, [{ssl, Tls}, {timeout, 30000}], [{body_format, binary}]) of
        {ok, {{_, Status, _}, _, Body}} when Status div 100 =:= 2 -> Body;
        Other -> throw({fail, io_lib:format("the faucet didn't answer as expected: ~P", [Other, 20])})
    end.
