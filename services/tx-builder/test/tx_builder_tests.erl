%%% @doc Tests needing no network: builds match Hakuzaru's, hashes match the chain's
%%% (spike E8), events decode, and the HTTP layer routes and reports errors. They run on
%%% the spike's probe contracts, which compile to known shapes (contracts/spike).
-module(tx_builder_tests).

-include_lib("eunit/include/eunit.hrl").
-include_lib("inets/include/httpd.hrl").

-define(CALLER, "ak_2h9aNfyyD3VNnS8NJqxJUkr8F1qdxWjh3NHSxuX51TbR24feig").
-define(BOOKER, "ct_QWM9Btm6yfg6s3xN7fg5hb4pv4QyfyksSpcLeDXY9EwuQ5N1V").
-define(TEMPLATE, "ct_D49yFRtcTMPgkcUCyyL7H69nc4Gpi2bMEEoGVt9BSerGTfKt1").

setup() ->
    ok = application:load(tx_builder),
    ok = tx_builder_contracts:load(os:getenv("TX_BUILDER_CONTRACTS")).

tx_builder_test_() ->
    {setup, fun setup/0, fun(_) -> application:unload(tx_builder) end,
     [fun call_is_what_hakuzaru_builds/0,
      fun create_is_what_hakuzaru_builds/0,
      fun hash_reproduces_the_chain/0,
      fun several_parts_hash_as_a_tuple/0,
      fun events_decode_by_topic/0,
      fun calls_decode_to_named_arguments/0,
      fun undecodable_calls_are_errors/0,
      fun numbers_no_reader_could_hold_are_errors/0,
      fun damaged_call_data_never_raises/0,
      fun strings_that_are_not_text_are_shown_as_hex/0,
      fun a_signature_on_our_transaction_is_accepted/0,
      fun altered_or_wrongly_signed_answers_are_refused/0,
      fun malformed_answers_are_refused_not_crashes/0,
      fun unknown_names_are_errors/0,
      fun http_health_and_hash/0,
      fun http_rejects_bad_requests/0,
      fun http_names_missing_or_mistyped_fields/0,
      fun creates_and_calls_carry_different_charges/0,
      fun a_dry_run_reports_what_the_call_would_do/0,
      fun a_dry_run_reports_why_a_call_would_be_refused/0,
      fun the_app_restarts_on_the_same_port/0,
      fun the_app_will_not_start_without_contracts/0]}.

book_args() ->
    [?TEMPLATE, ?CALLER, ?CALLER, "[]", "[" ++ ?CALLER ++ "]", "1000"].

call_is_what_hakuzaru_builds() ->
    Req = #{contract => ?BOOKER, contract_name => <<"probe-booker">>, function => "book",
            args => book_args(), caller => ?CALLER, amount => 7, nonce => 3, ttl => 999999,
            dry_run => false},
    {ok, #{tx := Tx, nonce := 3, ttl := 999999, dry_run_gas := null, fee_estimate := null}} =
        tx_builder_calls:call(Req),
    {ok, #{aaci := AACI}} = tx_builder_contracts:get(<<"probe-booker">>),
    ?assertEqual(hz:contract_call(?CALLER, 3, 5000000, 1000000000, 7, 999999, AACI, ?BOOKER,
                                  "book", {sophia, book_args()}),
                 {ok, Tx}).

create_is_what_hakuzaru_builds() ->
    Req = #{contract_name => <<"probe-escrow">>, args => ["1000"], caller => ?CALLER,
            amount => 1000, nonce => 4, ttl => 999999, dry_run => false},
    {ok, #{tx := Tx}} = tx_builder_calls:create(Req),
    {ok, #{built := Built}} = tx_builder_contracts:get(<<"probe-escrow">>),
    ?assertEqual(hz:contract_create_built(?CALLER, 4, 5000000, 1000000000, 1000, 999999, Built,
                                          {sophia, ["1000"]}),
                 {ok, Tx}).

%% Spike E8: the contract's Crypto.blake2b of this record matched the off-chain hash of
%% its FATE serialisation, {tuple, {100, <<"NLRTM">>}}.
hash_reproduces_the_chain() ->
    {ok, #{hash := Hash}} = tx_builder_fate:hash([part(<<"probe-escrow">>, "fingerprint", "t",
                                                       "{price = 100, location = \"NLRTM\"}")]),
    {ok, Expected} = eblake2:blake2b(32, gmb_fate_encoding:serialize({tuple, {100, <<"NLRTM">>}})),
    ?assertEqual(<<"#", (binary:encode_hex(Expected, lowercase))/binary>>, Hash).

several_parts_hash_as_a_tuple() ->
    Manifest = "#" ++ lists:duplicate(64, $a),
    {ok, #{hash := Hash}} = tx_builder_fate:hash([part(<<"probe-sized-escrow">>, "init", "manifest", Manifest),
                                                  part(<<"probe-sized-escrow">>, "init", "consignee", ?CALLER)]),
    {ok, <<_:8, Pub/binary>> = _} = {ok, <<0, (element(2, gmser_api_encoder:decode(list_to_binary(?CALLER))))/binary>>},
    Value = {tuple, {{bytes, binary:copy(<<16#aa>>, 32)}, {address, Pub}}},
    {ok, Expected} = eblake2:blake2b(32, gmb_fate_encoding:serialize(Value)),
    ?assertEqual(<<"#", (binary:encode_hex(Expected, lowercase))/binary>>, Hash).

events_decode_by_topic() ->
    {account_pubkey, Pub} = gmser_api_encoder:decode(list_to_binary(?CALLER)),
    Location = gmser_api_encoder:encode(contract_bytearray, <<"NLRTM">>),
    Log = [#{<<"address">> => <<"ct_x">>, <<"topics">> => [tx_builder_fate:topic(<<"RefundPaid">>), 12345],
             <<"data">> => <<"cb_Xfbg4g==">>},
           #{<<"address">> => <<"ct_x">>,
             <<"topics">> => [tx_builder_fate:topic(<<"CheckpointAdded">>), binary:decode_unsigned(Pub), 1, 255],
             <<"data">> => Location},
           #{<<"address">> => <<"ct_x">>, <<"topics">> => [42], <<"data">> => <<"cb_Xfbg4g==">>}],
    {ok, [Refund, Checkpoint, Unknown]} = tx_builder_fate:decode_events(<<"probe-sized-escrow">>, Log),
    ?assertMatch(#{event := <<"RefundPaid">>, fields := [12345]}, Refund),
    ?assertMatch(#{event := <<"CheckpointAdded">>, fields := [_, 1, _, <<"NLRTM">>]}, Checkpoint),
    #{fields := [Who, _, Evidence, _]} = Checkpoint,
    ?assertEqual(list_to_binary(?CALLER), Who),
    ?assertEqual(<<"#", (binary:copy(<<"0">>, 62))/binary, "ff">>, Evidence),
    ?assertMatch(#{event := null}, Unknown).

%% Encoded by Hakuzaru from Sophia literals, and read back.
calls_decode_to_named_arguments() ->
    Hash = "#" ++ lists:duplicate(64, $a),
    Decoded = fun(Name, Fun, Args) -> tx_builder_fate:decode_call(Name, call_data(Name, Fun, Args)) end,
    ?assertEqual({ok, #{function => <<"fingerprint">>,
                        args => #{<<"t">> => #{<<"price">> => 100, <<"location">> => <<"NLRTM">>}}}},
                 Decoded(<<"probe-escrow">>, "fingerprint", ["{price = 100, location = \"NLRTM\"}"])),
    Caller = list_to_binary(?CALLER),
    {ok, #{function := <<"init">>, args := Init}} =
        Decoded(<<"probe-sized-escrow">>, "init",
                [?CALLER, ?CALLER, ?CALLER, "[" ++ ?CALLER ++ "]", "[]", "1", "10", "50", Hash,
                 "[(\"NLRTM\", 60), (\"CNYTN\", 40)]", "1000"]),
    ?assertEqual(lists:sort([Caller, Caller, Caller, [Caller], [], 1, 10, 50, list_to_binary(Hash),
                             [[<<"NLRTM">>, 60], [<<"CNYTN">>, 40]], 1000]),
                 lists:sort(maps:values(Init))).

undecodable_calls_are_errors() ->
    Bytes = fun(Term) -> gmser_api_encoder:encode(contract_bytearray, gmb_fate_encoding:serialize(Term)) end,
    Decode = fun(Data) -> tx_builder_fate:decode_call(<<"probe-escrow">>, Data) end,
    Good = call_data(<<"probe-escrow">>, "fingerprint", ["{price = 1, location = \"X\"}"]),
    {ok, Raw} = gmser_api_encoder:safe_decode(contract_bytearray, Good),
    {tuple, {FunId, _}} = gmb_fate_encoding:deserialize(Raw),
    ?assertEqual({error, unknown_function}, Decode(Bytes({tuple, {<<1, 2, 3, 4>>, {tuple, {}}}}))),
    [?assertEqual({error, bad_call_data}, Decode(Data))
     || Data <- [<<"cb_nonsense">>, <<"tx_x">>, Bytes(7), Bytes({tuple, {FunId, {tuple, {}}}}),
                 Bytes({tuple, {FunId, {tuple, {7}}}}),
                 gmser_api_encoder:encode(contract_bytearray, <<255, 255>>)]],
    ?assertMatch({400, _}, http("POST", "/calls/decode", "{\"contract_name\":\"nope\",\"call_data\":\"cb_x\"}")),
    ?assertMatch({400, _}, http("POST", "/calls/decode", "{}")),
    Body = json:encode(#{contract_name => <<"probe-escrow">>, call_data => Good}),
    ?assertMatch({200, #{<<"function">> := <<"fingerprint">>}},
                 http("POST", "/calls/decode", binary_to_list(iolist_to_binary(Body)))).

numbers_no_reader_could_hold_are_errors() ->
    Call = fun(Price) ->
                   Literal = "{price = " ++ integer_to_list(Price) ++ ", location = \"X\"}",
                   tx_builder_fate:decode_call(<<"probe-escrow">>,
                                               call_data(<<"probe-escrow">>, "fingerprint", [Literal]))
           end,
    Most = (1 bsl 256) - 1,
    [?assertMatch({ok, #{args := #{<<"t">> := #{<<"price">> := N}}}}, Call(N)) || N <- [Most, -Most]],
    [?assertEqual({error, bad_call_data}, Call(N)) || N <- [Most + 1, -Most - 1, 1 bsl 20000]].

%% The decoder exits, as well as raising errors, on a variant that can't be.
damaged_call_data_never_raises() ->
    Good = call_data(<<"probe-escrow">>, "fingerprint", ["{price = 1, location = \"X\"}"]),
    {ok, Raw} = gmser_api_encoder:safe_decode(contract_bytearray, Good),
    {tuple, {FunId, _}} = gmb_fate_encoding:deserialize(Raw),
    Bytes = gmb_fate_encoding:serialize({tuple, {FunId, {tuple, {{variant, [0, 1], 1, {7}}}}}}),
    [begin
         <<Before:At/binary, _, After/binary>> = Bytes,
         Damaged = gmser_api_encoder:encode(contract_bytearray, <<Before/binary, Byte, After/binary>>),
         ?assertMatch({error, _}, tx_builder_fate:decode_call(<<"probe-escrow">>, Damaged))
     end || At <- lists:seq(0, byte_size(Bytes) - 1), Byte <- lists:seq(0, 255)].

%% Answers are signed as a wallet signs them, by Hakuzaru's own hz:sign_tx.
a_signature_on_our_transaction_is_accepted() ->
    {Signer, Secret} = keypair(1),
    Tx = unsigned(Signer, 3),
    Signed = hz:sign_tx(Tx, Secret, "groot.testnet"),
    {ok, Bytes} = gmser_api_encoder:safe_decode(transaction, Signed),
    {ok, Hash} = eblake2:blake2b(32, Bytes),
    ?assertEqual({200, #{<<"valid">> => true, <<"tx_hash">> => gmser_api_encoder:encode(tx_hash, Hash)}},
                 check(Tx, Signed, Signer, <<"groot.testnet">>)).

altered_or_wrongly_signed_answers_are_refused() ->
    {Signer, Secret} = keypair(1),
    {Other, OtherSecret} = keypair(2),
    Tx = unsigned(Signer, 3),
    Refused = fun(Reason, Signed) ->
                  ?assertEqual({200, #{<<"valid">> => false, <<"reason">> => Reason}},
                               check(Tx, Signed, Signer, <<"groot.testnet">>))
              end,
    %% Validly signed, but not the transaction we built.
    Refused(<<"TX_CHANGED">>, hz:sign_tx(unsigned(Signer, 4), Secret, "groot.testnet")),
    Refused(<<"TX_CHANGED">>, hz:sign_tx(unsigned(Other, 3), OtherSecret, "groot.testnet")),
    %% Our transaction, signed by someone else or for another network.
    Refused(<<"BAD_SIGNATURE">>, hz:sign_tx(Tx, OtherSecret, "groot.testnet")),
    Refused(<<"BAD_SIGNATURE">>, hz:sign_tx(Tx, Secret, "groot.mainnet")),
    Refused(<<"BAD_SIGNATURE">>, wrap([<<0:512>>], Tx)),
    %% R isn't a point on the curve, which the library raises on.
    Refused(<<"BAD_SIGNATURE">>, wrap([<<2:256/little, 0:256>>], Tx)),
    %% The same signature written a second way (S plus the group order) has another hash.
    {ok, Good} = gmser_api_encoder:safe_decode(transaction, hz:sign_tx(Tx, Secret, "groot.testnet")),
    [{signatures, [<<R:32/binary, S:256/little>>]}, _] =
        gmser_chain_objects:deserialize(signed_tx, 1, [{signatures, [binary]}, {transaction, binary}], Good),
    Order = (1 bsl 252) + 27742317777372353535851937790883648493,
    Refused(<<"BAD_SIGNATURE">>, wrap([<<R/binary, (S + Order):256/little>>], Tx)).

malformed_answers_are_refused_not_crashes() ->
    {Signer, _} = keypair(1),
    Tx = unsigned(Signer, 3),
    Sig = <<0:512>>,
    [?assertEqual({200, #{<<"valid">> => false, <<"reason">> => <<"MALFORMED">>}},
                  check(Tx, Signed, Signer, <<"groot.testnet">>))
     || Signed <- [Tx, <<"">>, <<"tx_nonsense">>, list_to_binary(?CALLER), wrap([], Tx),
                   wrap([Sig, Sig], Tx), wrap([<<1, 2>>], Tx),
                   gmser_api_encoder:encode(transaction, <<"junk">>)]],
    %% Our own fields being wrong is our mistake: an error, never a verdict on the answer.
    ?assertMatch({400, _}, check(<<"tx_nonsense">>, Tx, Signer, <<"groot.testnet">>)),
    ?assertMatch({400, _}, check(Tx, Tx, <<"ak_nonsense">>, <<"groot.testnet">>)),
    ?assertMatch({400, #{<<"error">> := <<"{missing,[unsigned,signed,signer,network_id]}">>}},
                 http("POST", "/signed/check", "{}")).

%% One hostile string must not stop everything after it from being read.
strings_that_are_not_text_are_shown_as_hex() ->
    Log = [#{<<"address">> => <<"ct_x">>, <<"topics">> => [tx_builder_fate:topic(<<"CheckpointAdded">>), 1, 1, 255],
             <<"data">> => gmser_api_encoder:encode(contract_bytearray, <<255, 254>>)}],
    {200, [#{<<"fields">> := Fields}]} =
        http("POST", "/events/decode",
             binary_to_list(iolist_to_binary(json:encode(#{contract_name => <<"probe-sized-escrow">>, log => Log})))),
    ?assertEqual(<<"#fffe">>, lists:last(Fields)),
    FunId = gmb_fate_code:symbol_identifier(<<"fingerprint">>),
    Data = gmb_fate_encoding:serialize({tuple, {FunId, {tuple, {{tuple, {1, <<255, 254>>}}}}}}),
    ?assertEqual({ok, #{function => <<"fingerprint">>,
                        args => #{<<"t">> => #{<<"price">> => 1, <<"location">> => <<"#fffe">>}}}},
                 tx_builder_fate:decode_call(<<"probe-escrow">>, gmser_api_encoder:encode(contract_bytearray, Data))).

%% Answers recorded from testnet (2026-12-29), for the fields we read.
dry_run(Type, Value) ->
    {ok, #{"results" => [#{"call_obj" => #{"gas_used" => 2042, "return_type" => Type,
                                           "return_value" => Value},
                           "result" => "ok"}]}}.

a_dry_run_reports_what_the_call_would_do() ->
    Outcome = fun(Type, Value) -> tx_builder_calls:outcome(dry_run("ok", Value), Type) end,
    %% QuoteRequest.fees() of a real quote.
    Names = ["fee_bps", "min_fee", "bond_bps", "confirm_window", "arbiter_fee_bps",
             "min_arbiter_fee", "deposit_window"],
    Fees = {record, [{N, integer} || N <- Names] ++ [{"treasury", address}]},
    #{dry_run_gas := 2042, refusal := null, returned := Returned} =
        Outcome(Fees, "cb_i28kb4gN4Lazp2P/wABvggGgb4GIb4gN4Lazp2P/wG+CBWCfAKBuQz2z4LY+JRaXymbtbT55s1zaJGukNJqhoB16lpB1abkkqz8="),
    ?assertMatch(#{<<"fee_bps">> := 100, <<"min_fee">> := 1000000000000000000,
                   <<"bond_bps">> := 0, <<"treasury">> := <<"ak_", _/binary>>}, Returned),
    %% agreement() before there is one: None.
    Option = {variant, [{"None", []}, {"Some", [integer]}]},
    ?assertMatch(#{refusal := null, returned := null}, Outcome(Option, "cb_r4IAAQA/aHG2bw==")),
    %% A value we can't show never stops the transaction being built.
    ?assertMatch(#{dry_run_gas := 2042, refusal := null, returned := null}, Outcome(void, "cb_junk")).

a_dry_run_reports_why_a_call_would_be_refused() ->
    Refusal = fun(Answer) -> maps:with([dry_run_gas, refusal, returned], tx_builder_calls:outcome(Answer, integer)) end,
    ?assertEqual(#{dry_run_gas => 2042, refusal => <<"NOT_INVITED">>, returned => null},
                 Refusal(dry_run("revert", "cb_LU5PVF9JTlZJVEVE7dOw3A=="))),
    ?assertEqual(#{dry_run_gas => 2042, refusal => <<"Function with hash <<65,15,204,157>> is not payable">>,
                   returned => null},
                 Refusal(dry_run("error", "cb_RnVuY3Rpb24gd2l0aCBoYXNoIDw8NjUsMTUsMjA0LDE1Nz4+IGlzIG5vdCBwYXlhYmxlBvk6Nw=="))),
    ?assertEqual(#{dry_run_gas => null, refusal => <<"insufficient_funds">>, returned => null},
                 Refusal({ok, #{"results" => [#{"reason" => "Internal error:\n  insufficient_funds\n",
                                                "result" => "error"}]}})),
    %% Refused, even if the reason can't be read.
    [?assertMatch(#{refusal := <<"reverted">>}, Refusal(dry_run(Type, "cb_junk")))
     || Type <- ["revert", "error"]],
    %% No answer isn't a refusal.
    ?assertEqual(#{dry_run_gas => null, refusal => null, returned => null}, Refusal({error, timeout})).

unknown_names_are_errors() ->
    ?assertEqual({error, {unknown_contract, <<"nope">>}}, tx_builder_contracts:get(<<"nope">>)),
    ?assertMatch({error, {unknown_argument, "fingerprint", "x"}},
                 tx_builder_fate:hash([part(<<"probe-escrow">>, "fingerprint", "x", "1")])).

http_health_and_hash() ->
    {200, Health} = http("GET", "/health", ""),
    ?assert(lists:member(<<"probe-escrow">>, maps:get(<<"contracts">>, Health))),
    Body = json:encode(#{parts => [#{contract_name => <<"probe-escrow">>, function => <<"fingerprint">>,
                                     argument => <<"t">>, value => <<"{price = 100, location = \"NLRTM\"}">>}]}),
    {200, #{<<"hash">> := <<"#", _/binary>>}} = http("POST", "/hash", binary_to_list(iolist_to_binary(Body))).

http_rejects_bad_requests() ->
    ?assertMatch({404, _}, http("GET", "/nowhere", "")),
    ?assertMatch({400, #{<<"error">> := <<"bad_json">>}}, http("POST", "/hash", "{not json")),
    ?assertMatch({400, _}, http("POST", "/events/decode", "{\"contract_name\":\"nope\",\"log\":[]}")),
    ?assertMatch({400, #{<<"error">> := <<"{missing,[contract,contract_name,function,args,caller]}">>}},
                 http("POST", "/calls", "{}")),
    ?assertMatch({400, #{<<"error">> := <<"{missing,[contract_name,args,caller]}">>}},
                 http("POST", "/creates", "{}")).

%% A caller's mistake is a 400 that names the problem, never a 500 (review on #136).
http_names_missing_or_mistyped_fields() ->
    Bad = fun(Path, Body) -> element(1, http("POST", Path, Body)) end,
    ?assertEqual(400, Bad("/hash", "{}")),
    ?assertEqual(400, Bad("/hash", "{\"parts\":\"x\"}")),
    ?assertEqual(400, Bad("/hash", "{\"parts\":[{\"contract_name\":\"probe-escrow\"}]}")),
    ?assertEqual(400, Bad("/hash", "{\"parts\":[7]}")),
    ?assertMatch({400, #{<<"error">> := <<"{missing,[contract_name,log]}">>}},
                 http("POST", "/events/decode", "{}")),
    ?assertMatch({400, #{<<"error">> := <<"{missing,[log]}">>}},
                 http("POST", "/events/decode", "{\"contract_name\":\"probe-escrow\"}")),
    ?assertEqual(400, Bad("/events/decode", "{\"contract_name\":\"probe-escrow\",\"log\":\"x\"}")),
    ?assertEqual(400, Bad("/calls", "{\"contract\":\"ct_x\",\"contract_name\":\"probe-escrow\",\"function\":7,\"args\":[],\"caller\":\"ak_x\"}")).

%% Spike E18: a call carries about 182,600 gas beyond execution; a create about 88,000
%% plus about 11.5 per byte of code and source, so it can't share the call's charge.
creates_and_calls_carry_different_charges() ->
    {ok, #{built := Built}} = tx_builder_contracts:get(<<"probe-escrow">>),
    Bytes = byte_size(maps:get(byte_code, Built)) + iolist_size(maps:get(contract_source, Built)),
    ?assertEqual(182600, tx_builder_calls:charge_gas(call)),
    ?assertEqual(88000 + Bytes * 11500 div 1000, tx_builder_calls:charge_gas({create, Built})).

%% Stopping the app must stop its listener, or a restart can't bind the port.
the_app_restarts_on_the_same_port() ->
    application:set_env(tx_builder, port, 18791),
    {ok, _} = application:ensure_all_started(tx_builder),
    ok = application:stop(tx_builder),
    ?assertMatch({ok, _}, application:ensure_all_started(tx_builder)),
    ok = application:stop(tx_builder).

%% Answering "ok" with nothing to build from would hide a bad image or setting.
the_app_will_not_start_without_contracts() ->
    Dir = os:getenv("TX_BUILDER_CONTRACTS"),
    os:unsetenv("TX_BUILDER_CONTRACTS"),
    try
        [begin
             application:set_env(tx_builder, contracts_dir, None),
             ?assertMatch({error, {tx_builder, _}}, application:ensure_all_started(tx_builder))
         end || None <- [undefined, "/nowhere"]]
    after
        os:putenv("TX_BUILDER_CONTRACTS", Dir)
    end.

a_node_is_host_and_port_or_a_url_test_() ->
    [?_assertEqual({"n.example", 4013}, tx_builder_app:host_port(Node))
     || Node <- ["n.example:4013", "http://n.example:4013", "http://n.example:4013/", "http://n.example:4013/v3"]]
    ++ [?_assertError({bad_node_address, _, _}, tx_builder_app:host_port(Node)) || Node <- ["n.example", "https://n.example:4013", "http://n.example"]].

call_data(Name, Fun, Args) ->
    {ok, #{aaci := AACI}} = tx_builder_contracts:get(Name),
    {ok, {ArgDefs, _}} = hz_aaci:get_function_signature(AACI, Fun),
    Fates = [element(2, {ok, _} = hz_sophia:parse_literal(Type, Arg)) || {{_, Type}, Arg} <- lists:zip(ArgDefs, Args)],
    {ok, Data} = gmb_fate_abi:create_calldata(Fun, Fates),
    gmser_api_encoder:encode(contract_bytearray, Data).

keypair(N) ->
    #{public := Pub, secret := Secret} = ecu_eddsa:sign_seed_keypair(<<N:256>>),
    {gmser_api_encoder:encode(account_pubkey, Pub), Secret}.

unsigned(Signer, Nonce) ->
    {ok, #{tx := Tx}} =
        tx_builder_calls:call(#{contract => ?BOOKER, contract_name => <<"probe-booker">>,
                                function => "book", args => book_args(), dry_run => false,
                                caller => binary_to_list(Signer), nonce => Nonce, ttl => 999999}),
    iolist_to_binary(Tx).

wrap(Signatures, Tx) ->
    {ok, Inner} = gmser_api_encoder:safe_decode(transaction, Tx),
    gmser_api_encoder:encode(transaction,
        gmser_chain_objects:serialize(signed_tx, 1, [{signatures, [binary]}, {transaction, binary}],
                                      [{signatures, Signatures}, {transaction, Inner}])).

check(Unsigned, Signed, Signer, NetworkID) ->
    http("POST", "/signed/check",
         binary_to_list(iolist_to_binary(json:encode(#{unsigned => Unsigned, signed => Signed,
                                                       signer => Signer, network_id => NetworkID})))).

part(Name, Fun, Arg, Value) ->
    #{contract_name => Name, function => Fun, argument => Arg, value => Value}.

http(Method, Uri, Body) ->
    {proceed, [{response, {response, Headers, [Json]}}]} =
        tx_builder_http:do(#mod{method = Method, request_uri = Uri, entity_body = Body}),
    {proplists:get_value(code, Headers), json:decode(Json)}.
