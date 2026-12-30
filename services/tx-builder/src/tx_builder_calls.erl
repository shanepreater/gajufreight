%%% @doc Builds unsigned contract calls and creates, with a fee estimate, for a wallet to
%%% sign over GRIDS. The nonce comes from the account's mined state, never the pending
%%% count, so a transaction that will never be mined can't block later ones (spike).
-module(tx_builder_calls).

-export([call/1, create/1, outcome/2, charge_gas/1]).

%% Req: contract (ct_...), contract_name, function, args (Sophia literals), caller;
%% optional amount, nonce, ttl (absolute height), gas, dry_run (default true).
call(Req = #{contract := Contract, contract_name := Name, function := Fun, args := Args,
             caller := Caller}) ->
    maybe
        {ok, #{aaci := AACI}} ?= tx_builder_contracts:get(Name),
        {ok, Nonce, TTL} ?= nonce_and_ttl(Caller, Req),
        {ok, Tx} ?= hz:contract_call(Caller, Nonce, gas(Req), gas_price(), amount(Req), TTL,
                                     AACI, Contract, Fun, {sophia, Args}),
        {ok, {_Args, Returns}} = hz_aaci:get_function_signature(AACI, Fun),
        {ok, result(Tx, Nonce, TTL, Req, charge_gas(call), Returns)}
    end.

%% Req: contract_name, args (init's Sophia literals), caller; optional as for call/1.
create(Req = #{contract_name := Name, args := Args, caller := Caller}) ->
    maybe
        {ok, #{built := Built}} ?= tx_builder_contracts:get(Name),
        {ok, Nonce, TTL} ?= nonce_and_ttl(Caller, Req),
        {ok, Tx} ?= hz:contract_create_built(Caller, Nonce, gas(Req), gas_price(), amount(Req),
                                             TTL, Built, {sophia, Args}),
        {ok, result(Tx, Nonce, TTL, Req, charge_gas({create, Built}), none)}
    end.

nonce_and_ttl(Caller, Req) ->
    maybe
        {ok, Nonce} ?= case maps:find(nonce, Req) of {ok, N} -> {ok, N}; error -> mined_nonce(Caller) end,
        {ok, TTL} ?= case maps:find(ttl, Req) of {ok, T} -> {ok, T}; error -> default_ttl() end,
        {ok, Nonce, TTL}
    end.

mined_nonce(Caller) ->
    case hz:acc(Caller) of
        {ok, #{"nonce" := N}} -> {ok, N + 1};
        {error, "Account not found"} -> {ok, 1};
        {error, Reason} -> {error, {node, Reason}}
    end.

default_ttl() ->
    case hz:top_height() of
        {ok, Height} -> {ok, Height + tx_builder_app:config(ttl_blocks)};
        {error, Reason} -> {error, {node, Reason}}
    end.

%% The gas a transaction is charged beyond what /dry_run reports (spike E18): a call's
%% fixed charge, or a create's base plus its size in code and source.
charge_gas(call) ->
    tx_builder_app:config(fixed_charge_gas);
charge_gas({create, Built}) ->
    Bytes = byte_size(maps:get(byte_code, Built)) + iolist_size(maps:get(contract_source, Built)),
    tx_builder_app:config(create_base_gas) + Bytes * tx_builder_app:config(create_gas_per_kb) div 1000.

result(Tx, Nonce, TTL, Req, ChargeGas, Returns) ->
    Answer = case maps:get(dry_run, Req, true) of
                 true -> dry_run(Tx);
                 false -> not_run
             end,
    Outcome = #{dry_run_gas := DryGas} = outcome(Answer, Returns),
    Fee = case DryGas of
              null -> null;
              _ -> (DryGas + ChargeGas) * gas_price()
          end,
    Outcome#{tx => Tx, nonce => Nonce, ttl => TTL, fee_estimate => Fee}.

%% hz:dry_run/1 also asks for tx_events, which makes testnet's node answer "Internal
%% server error" (2026-10-07), so the request is built here without it.
dry_run(Tx) ->
    case hz:top_block() of
        {ok, #{"hash" := Top}} ->
            hz:dry_run_map(#{top => to_binary(Top), accounts => [], txs => [#{tx => to_binary(Tx)}]});
        Error ->
            Error
    end.

%% What the dry run says the transaction would do: its execution gas only (spike E10, E18),
%% what the call returns, and why it would fail, if it would: the contract's own code, or the
%% node's words. All null if there was no usable answer, which says nothing about the call.
outcome({ok, #{"results" := [#{"call_obj" := Call}]}}, Returns) ->
    #{"gas_used" := Gas, "return_type" := Type, "return_value" := Value} = Call,
    case Type of
        "ok" -> outcome(Gas, decoded(Returns, Value, null), null);
        "revert" -> outcome(Gas, null, decoded(string, Value, <<"reverted">>));
        "error" -> outcome(Gas, null, tx_builder_fate:payload(to_binary(Value), <<"reverted">>))
    end;
outcome({ok, #{"results" := [#{"result" := "error", "reason" := Reason}]}}, _) ->
    outcome(null, null, to_binary(string:trim(lists:last(string:split(Reason, ":")))));
outcome(_, _) ->
    outcome(null, null, null).

outcome(Gas, Returned, Refusal) -> #{dry_run_gas => Gas, returned => Returned, refusal => Refusal}.

decoded(Type, Value, Default) ->
    case tx_builder_fate:decode_value(Type, to_binary(Value)) of
        {ok, Decoded} -> Decoded;
        error -> Default
    end.

to_binary(Value) when is_binary(Value) -> Value;
to_binary(Value) -> list_to_binary(Value).

gas(Req) -> maps:get(gas, Req, tx_builder_app:config(gas)).
gas_price() -> tx_builder_app:config(gas_price).
amount(Req) -> maps:get(amount, Req, 0).
