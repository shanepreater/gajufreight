%% The deployment's steps against a pretend chain: run with contracts/tools/test.sh.
-module(deployment_tests).
-include_lib("eunit/include/eunit.hrl").

%% The chain is this process's dictionary. `mined` maps hashes to results and `sent` lists the
%% operations that took effect, newest first. Like a real chain, it mines one transaction per
%% nonce. `stop` is {N, When}: the run dies around the Nth new transaction, which is then not
%% posted, posted, or `hidden`: posted where this node can't see it until reveal/0.
chain(Sources) ->
    #{source => fun(Name) -> maps:get(Name, Sources) end,
      build => fun build/1,
      submit => fun submit/1,
      expired => fun(TTL) -> get(height) > TTL end,
      find => fun(Hash) -> maps:get(Hash, get(mined), missing) end,
      save => fun(M) -> put(saved, M) end}.

build(Op) ->
    N = get(built) + 1,
    put(built, N),
    Tx = {N, length(get(sent)) + 1, Op},  % the next nonce, as far as this node knows
    Details = case Op of {create, _, _} -> #{<<"compiler">> => get(compiler)}; _ -> #{} end,
    {hash(Tx), Tx, get(height) + 20, Details}.

hash({N, _, _}) -> <<"th_", (integer_to_binary(N))/binary>>.

submit(Tx = {N, _, _}) ->
    case get(stop) of
        {N, before_post} -> throw(stopped);
        {N, hidden} -> put(hidden, Tx), throw(stopped);
        {N, after_post} -> mine(Tx), throw(stopped);
        _ -> mine(Tx)
    end.

mine(Tx = {N, Nonce, Op}) ->
    Next = length(get(sent)) + 1,
    case Nonce of
        Next ->
            Result = case get(revert) of
                         N -> #{ok => false, reason => "ONLY_ADMIN", height => N};
                         _ -> #{ok => true, height => 100 + N, value => N, contract => <<"ct_", (integer_to_binary(N))/binary>>}
                     end,
            put(mined, (get(mined))#{hash(Tx) => Result}),
            put(sent, [Op | get(sent)]);
        _ -> ok  % a used nonce: never mined
    end.

reveal() -> mine(get(hidden)).

fresh() ->
    [put(K, V) || {K, V} <- [{built, 0}, {height, 0}, {mined, #{}}, {sent, []}, {saved, #{}},
                             {stop, none}, {revert, none}, {compiler, <<"9">>}]].

sources() -> #{<<"platform">> => <<"p1">>, <<"quote-request">> => <<"q1">>, <<"shipment-escrow">> => <<"e1">>}.

sent() -> [element(1, Op) || Op <- lists:reverse(get(sent))].

-define(ALL, [create, create, propose, approve, create, propose, approve]).

deployed() ->
    fresh(),
    deployment:run(chain(sources()), #{}).

contract(Name, #{<<"contracts">> := Contracts}) -> maps:get(Name, Contracts).
voted(Name, #{<<"votes">> := Votes}) -> maps:get(Name, Votes).

deploys_in_order_test() ->
    M = deployed(),
    ?assertEqual([{create, <<"platform">>, none},
                  {create, <<"quote-request">>, <<"ct_1">>},
                  {propose, <<"quote-request">>, <<"ct_1">>, <<"ct_2">>},
                  {approve, 3, <<"ct_1">>},
                  {create, <<"shipment-escrow">>, <<"ct_1">>},
                  {propose, <<"shipment-escrow">>, <<"ct_1">>, <<"ct_5">>},
                  {approve, 6, <<"ct_1">>}], lists:reverse(get(sent))),
    ?assertEqual(M, get(saved)),
    ?assertEqual(#{<<"source_sha256">> => <<"p1">>, <<"tx">> => <<"th_1">>, <<"address">> => <<"ct_1">>,
                   <<"height">> => 101, <<"compiler">> => <<"9">>}, contract(<<"platform">>, M)),
    ?assertEqual(#{<<"platform">> => <<"ct_1">>, <<"template">> => <<"ct_2">>, <<"proposal">> => 3,
                   <<"propose_tx">> => <<"th_3">>, <<"approve_tx">> => <<"th_4">>, <<"height">> => 104},
                 voted(<<"quote-request">>, M)).

second_run_sends_nothing_test() ->
    M = deployed(),
    ?assertEqual(M, deployment:run(chain(sources()), M)),
    ?assertEqual(?ALL, sent()).

%% Stopped at every transaction: nothing takes effect twice, and the next run signs nothing
%% again for the step it was on.
stopped_run_resumes_test() ->
    [begin
         fresh(),
         put(stop, {N, When}),
         ?assertThrow(stopped, deployment:run(chain(sources()), #{})),
         put(stop, none),
         deployment:run(chain(sources()), get(saved)),
         ?assertEqual({N, When, ?ALL, 7}, {N, When, sent(), get(built)})
     end || N <- lists:seq(1, 7), When <- [before_post, after_post]].

%% The next run asks a node that hasn't seen the transaction, which is mined later. Signing
%% another would lose track of the first and deploy or vote twice.
transaction_unseen_by_this_node_is_not_replaced_test() ->
    [begin
         fresh(),
         put(stop, {N, hidden}),
         ?assertThrow(stopped, deployment:run(chain(sources()), #{})),
         put(stop, none),
         deployment:run(chain(sources()), get(saved)),
         reveal(),
         M = deployment:run(chain(sources()), get(saved)),
         ?assertEqual({N, ?ALL, 7}, {N, sent(), get(built)}),
         ?assertEqual(<<"ct_1">>, maps:get(<<"address">>, contract(<<"platform">>, M)))
     end || N <- lists:seq(1, 7)].

%% Mined just after the look-up, as the chain passes its last block: it can't be replaced.
transaction_mined_after_the_look_up_is_not_replaced_test() ->
    [begin
         fresh(),
         put(stop, {N, hidden}),
         ?assertThrow(stopped, deployment:run(chain(sources()), #{})),
         put(stop, none),
         Hidden = hash(get(hidden)),
         Chain = #{find := Find} = chain(sources()),
         Late = fun(Hash) ->
                    Seen = Find(Hash),
                    Hash =:= Hidden andalso Seen =:= missing andalso begin reveal(), put(height, 21) end,
                    Seen
                end,
         deployment:run(Chain#{find := Late}, get(saved)),
         ?assertEqual({N, ?ALL, 7}, {N, sent(), get(built)})
     end || N <- lists:seq(1, 7)].

%% Once a lost transaction can no longer be mined, a new one takes its place.
expired_transaction_is_replaced_test() ->
    [begin
         fresh(),
         put(stop, {N, before_post}),
         ?assertThrow(stopped, deployment:run(chain(sources()), #{})),
         put(stop, none), put(height, Height),
         deployment:run(chain(sources()), get(saved)),
         ?assertEqual({N, Height, ?ALL, Built}, {N, Height, sent(), get(built)})
     end || N <- lists:seq(1, 7), {Height, Built} <- [{20, 7}, {21, 8}]].

changed_template_is_redeployed_and_voted_in_test() ->
    M = deployed(),
    New = deployment:run(chain((sources())#{<<"shipment-escrow">> := <<"e2">>}), M),
    ?assertEqual(?ALL ++ [create, propose, approve], sent()),
    ?assertEqual(maps:get(<<"address">>, contract(<<"shipment-escrow">>, New)),
                 maps:get(<<"template">>, voted(<<"shipment-escrow">>, New))),
    ?assertNotEqual(contract(<<"shipment-escrow">>, M), contract(<<"shipment-escrow">>, New)),
    ?assertEqual(contract(<<"platform">>, M), contract(<<"platform">>, New)).

%% A template is compiled for one platform and voted in there, so a new platform needs both again.
new_platform_gets_its_own_templates_test() ->
    M = #{<<"contracts">> := Contracts} = deployed(),
    deployment:run(chain(sources()), M#{<<"contracts">> := maps:remove(<<"platform">>, Contracts)}),
    ?assertEqual(?ALL ++ ?ALL, sent()).

changed_platform_is_refused_test() ->
    M = deployed(),
    ?assertThrow({fail, _}, deployment:run(chain((sources())#{<<"platform">> := <<"p2">>}), M)),
    ?assertEqual(?ALL, sent()).

%% The first run's Platform may be on the chain although the manifest doesn't know it yet.
changed_platform_is_refused_mid_deployment_test() ->
    [begin
         fresh(),
         put(stop, {1, When}),
         ?assertThrow(stopped, deployment:run(chain(sources()), #{})),
         put(stop, none),
         ?assertThrow({fail, _}, deployment:run(chain((sources())#{<<"platform">> := <<"p2">>}), get(saved))),
         ?assertEqual(1, get(built))
     end || When <- [before_post, after_post, hidden]].

%% A resumed run may use other tools: the manifest must describe the build that was sent.
resumed_run_records_the_original_build_test() ->
    [begin
         fresh(),
         put(stop, {2, When}),
         ?assertThrow(stopped, deployment:run(chain(sources()), #{})),
         put(stop, none), put(compiler, <<"10">>), put(height, Height),
         M = deployment:run(chain(sources()), get(saved)),
         ?assertEqual({When, Height, Compiler}, {When, Height, maps:get(<<"compiler">>, contract(<<"quote-request">>, M))})
     end || {When, Height, Compiler} <- [{before_post, 0, <<"9">>}, {after_post, 0, <<"9">>},
                                         {before_post, 21, <<"10">>}]].

%% A node that doesn't know a finished step, a contract or a vote, must not trigger another.
unknown_deployment_is_refused_test() ->
    [begin
         M = deployed(),
         put(mined, maps:remove(Hash, get(mined))),
         ?assertThrow({fail, _}, deployment:run(chain(sources()), M)),
         ?assertEqual(?ALL, sent())
     end || Hash <- [<<"th_1">>, <<"th_2">>, <<"th_3">>, <<"th_4">>]].

%% A vote the contract rejects is proposed again, as the old proposal may have expired: whether
%% the run that sent it saw the rejection, or the next one found it.
rejected_vote_starts_again_test() ->
    [begin
         fresh(),
         put(revert, 4), put(stop, Stop),
         ?assertThrow(_, deployment:run(chain(sources()), #{})),
         put(stop, none),
         Stop =:= none orelse ?assertThrow({fail, _}, deployment:run(chain(sources()), get(saved))),
         put(revert, none),
         deployment:run(chain(sources()), get(saved)),
         ?assertEqual([create, create, propose, approve, propose, approve, create, propose, approve], sent())
     end || Stop <- [none, {4, after_post}]].

%% Hakuzaru hands on the node's "not found" as a success.
missing_transaction_is_an_error_test() ->
    ?assertEqual({error, "Transaction not found"}, chain_tx:answer({ok, #{"reason" => "Transaction not found"}})),
    ?assertEqual({ok, #{"block_height" => 5}}, chain_tx:answer({ok, #{"block_height" => 5}})).
