%% The demo's arbiters against a pretend platform: run with contracts/tools/test.sh.
-module(demo_arbiters_tests).
-include_lib("eunit/include/eunit.hrl").

-define(VALID_FOR, 100).

%% The platform is this process's dictionary: `record` is what it holds for the arbiter, judged
%% by the contract's own rule (is_current in platform.aes), and `sent` counts verifications.
chain() ->
    #{height => fun() -> get(height) end,
      view => fun view/2,
      verify => fun([_, Commitment, Expires, Roles]) ->
                    put(sent, get(sent) + 1),
                    put(record, #{commitment => Commitment, expires => list_to_integer(Expires),
                                  revoked => false, arbiter => Roles =:= "[Arbiter]"})
                end}.

view(Fun, _) ->
    {ok, case {get(record), Fun} of
             {none, _} -> false;
             {R, "matches"} -> current(R) andalso maps:get(commitment, R) =:= commitment();
             {R, "is_arbiter"} -> current(R) andalso maps:get(arbiter, R)
         end}.

current(#{revoked := Revoked, expires := Expires}) -> not Revoked andalso get(height) =< Expires.

arbiter() ->
    {ok, [A | _]} = demo_arbiters:parse(records()),
    A#{address => "ak_1", commitment => <<1:256>>}.

commitment() -> "#" ++ lists:duplicate(63, $0) ++ "1".

records() ->
    put(next, 0),
    demo_arbiters:new(fun() -> put(next, get(next) + 1), <<(get(next)):256>> end).

%% Runs ensure with this record on the platform; returns its answer and how many were sent.
run(Record) ->
    [put(K, V) || {K, V} <- [{height, 1000}, {sent, 0}, {record, Record}]],
    {demo_arbiters:ensure(arbiter(), ?VALID_FOR, chain()), get(sent)}.

held(Changes) ->
    maps:merge(#{commitment => commitment(), expires => 5000, revoked => false, arbiter => true}, Changes).

verifies_a_new_arbiter_once_test() ->
    ?assertEqual({verified, 1}, run(none)),
    ?assertMatch(#{expires := 1100, arbiter := true}, get(record)),
    ?assertEqual(already, demo_arbiters:ensure(arbiter(), ?VALID_FOR, chain())),
    ?assertEqual(1, get(sent)).

sends_nothing_for_a_current_record_test() -> ?assertEqual({already, 0}, run(held(#{}))).

still_current_in_its_last_block_test() -> ?assertEqual({already, 0}, run(held(#{expires => 1000}))).

renews_one_block_after_expiry_test() -> ?assertEqual({verified, 1}, run(held(#{expires => 999}))).

verifies_a_revoked_arbiter_again_test() -> ?assertEqual({verified, 1}, run(held(#{revoked => true}))).

verifies_again_when_the_role_is_missing_test() -> ?assertEqual({verified, 1}, run(held(#{arbiter => false}))).

verifies_again_when_the_details_differ_test() -> ?assertEqual({verified, 1}, run(held(#{commitment => "#ff"}))).

fails_when_the_platform_still_disagrees_test() ->
    run(none),
    Ignored = (chain())#{verify := fun(_) -> put(record, none) end},
    put(record, none),
    ?assertThrow({fail, _}, demo_arbiters:ensure(arbiter(), ?VALID_FOR, Ignored)).

reads_the_file_it_writes_test() ->
    {ok, Arbiters} = demo_arbiters:parse(json:decode(iolist_to_binary(json:encode(records())))),
    ?assertEqual([<<"Freight Arbitration Desk">>, <<"Marine Surveyors Guild">>, <<"Independent Cargo Assessor">>],
                 [N || #{name := N} <- Arbiters]).

%% A damaged record must stop the run, not leave a smaller panel.
refuses_an_incomplete_file_test() ->
    Records = [A, B, C] = records(),
    [?assertEqual(error, demo_arbiters:parse([A, B, maps:remove(Key, C)])) || Key <- maps:keys(C)],
    [?assertEqual(error, demo_arbiters:parse(Bad))
     || Bad <- [[], [A, B], [A, B, C, C], [A, B, B], #{}, [A, B, <<"x">>],
                [A, B, C#{<<"salt_hex">> := <<"abcd">>}], [A, B, C#{<<"seed_hex">> := <<"zz">>}],
                [A, B, C#{<<"name">> := 7}]]],
    ?assertMatch({ok, [_, _, _]}, demo_arbiters:parse(Records)).
