%% The deployment's steps against a pretend chain: run with contracts/tools/test.sh.
-module(deployment_tests).
-include_lib("eunit/include/eunit.hrl").

%% The chain is this process's dictionary: `mined` maps hashes to results, `sent` lists the
%% operations posted, newest first, and `lose` makes a post vanish or crash.
chain(Sources) ->
    #{source => fun(Name) -> maps:get(Name, Sources) end,
      details => fun(_, _) -> #{<<"compiler">> => <<"9">>} end,
      build => fun(Op) -> N = get(count) + 1, put(count, N), {<<"th_", (integer_to_binary(N))/binary>>, {N, Op}} end,
      submit => fun submit/1,
      find => fun(Hash) -> maps:get(Hash, get(mined), missing) end,
      save => fun(M) -> put(saved, M) end}.

submit({N, Op}) ->
    get(crash) =:= N andalso get(crash_when) =:= before_post andalso throw(crashed),
    Result = case get(revert) of
                 N -> #{ok => false, reason => "ONLY_ADMIN", height => N};
                 _ -> #{ok => true, height => 100 + N, value => N, contract => <<"ct_", (integer_to_binary(N))/binary>>}
             end,
    put(mined, (get(mined))#{<<"th_", (integer_to_binary(N))/binary>> => Result}),
    put(sent, [Op | get(sent)]),
    get(crash) =:= N andalso throw(crashed),
    ok.

fresh() ->
    [put(K, V) || {K, V} <- [{count, 0}, {mined, #{}}, {sent, []}, {saved, #{}}, {crash, none},
                             {crash_when, none}, {revert, none}]].

sources() -> #{<<"platform">> => <<"p1">>, <<"quote-request">> => <<"q1">>, <<"shipment-escrow">> => <<"e1">>}.

sent() -> [element(1, Op) || Op <- lists:reverse(get(sent))].

deploys_in_order_test() ->
    fresh(),
    M = deployment:run(chain(sources()), #{}),
    ?assertEqual([{create, <<"platform">>, none},
                  {create, <<"quote-request">>, <<"ct_1">>},
                  {propose, <<"quote-request">>, <<"ct_1">>, <<"ct_2">>},
                  {approve, 3, <<"ct_1">>},
                  {create, <<"shipment-escrow">>, <<"ct_1">>},
                  {propose, <<"shipment-escrow">>, <<"ct_1">>, <<"ct_5">>},
                  {approve, 6, <<"ct_1">>}], lists:reverse(get(sent))),
    ?assertEqual(M, get(saved)).

second_run_sends_nothing_test() ->
    fresh(),
    M = deployment:run(chain(sources()), #{}),
    put(sent, []),
    ?assertEqual(M, deployment:run(chain(sources()), M)),
    ?assertEqual([], sent()).

%% Interrupted at every transaction, after it reached the chain and before: no step is repeated.
interrupted_run_resumes_test() ->
    [begin
         fresh(),
         put(crash, N), put(crash_when, When),
         ?assertThrow(crashed, deployment:run(chain(sources()), #{})),
         put(crash, none),
         deployment:run(chain(sources()), get(saved)),
         ?assertEqual([create, create, propose, approve, create, propose, approve], sent())
     end || N <- lists:seq(1, 7), When <- [before_post, after_post]].

changed_template_is_redeployed_and_voted_in_test() ->
    fresh(),
    M = deployment:run(chain(sources()), #{}),
    put(sent, []),
    New = deployment:run(chain((sources())#{<<"shipment-escrow">> := <<"e2">>}), M),
    ?assertEqual([create, propose, approve], sent()),
    #{<<"votes">> := #{<<"shipment-escrow">> := #{<<"template">> := Voted}},
      <<"contracts">> := #{<<"shipment-escrow">> := #{<<"address">> := Deployed}}} = New,
    ?assertEqual(Deployed, Voted),
    ?assertEqual(maps:get(<<"platform">>, maps:get(<<"contracts">>, M)),
                 maps:get(<<"platform">>, maps:get(<<"contracts">>, New))).

changed_platform_is_refused_test() ->
    fresh(),
    M = deployment:run(chain(sources()), #{}),
    put(sent, []),
    ?assertThrow({fail, _}, deployment:run(chain((sources())#{<<"platform">> := <<"p2">>}), M)),
    ?assertEqual([], sent()).

%% A node that doesn't know a finished deployment must not trigger a second one.
unknown_deployment_is_refused_test() ->
    fresh(),
    M = deployment:run(chain(sources()), #{}),
    put(sent, []), put(mined, #{}),
    ?assertThrow({fail, _}, deployment:run(chain(sources()), M)),
    ?assertEqual([], sent()).

failed_transaction_stops_the_run_test() ->
    fresh(),
    put(revert, 4),
    ?assertThrow({fail, _}, deployment:run(chain(sources()), #{})),
    ?assertEqual([create, create, propose, approve], sent()),
    %% The next run proposes again, as the old proposal may have expired.
    put(revert, none), put(sent, []),
    deployment:run(chain(sources()), get(saved)),
    ?assertEqual([propose, approve, create, propose, approve], sent()).
