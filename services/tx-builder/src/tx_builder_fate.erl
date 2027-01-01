%%% @doc FATE hashes, and event and call decoding, so services never re-implement FATE encoding.
%%%
%%% A hash is blake2b-256 of a value's FATE serialisation, exactly what a contract's
%%% Crypto.blake2b computes (spike E8). Each value is a Sophia literal whose type is an
%%% argument of a known function; several values hash as a tuple, which is how the job
%%% hash blake2b((manifest, consignee)) is formed.
-module(tx_builder_fate).

-export([hash/1, decode_events/2, decode_call/2, decode_value/2, payload/2, topic/1]).

%% Sophia's integers have no limit, but readers' do: Python won't parse over 4,300 digits.
-define(TOO_BIG, (1 bsl 256)).

%% Parts: [#{contract_name, function, argument, value}].
hash(Parts) ->
    maybe
        {ok, Fates} ?= fates(Parts, []),
        Value = case Fates of [One] -> One; _ -> {tuple, list_to_tuple(Fates)} end,
        {ok, Hash} ?= eblake2:blake2b(32, gmb_fate_encoding:serialize(Value)),
        {ok, #{hash => <<"#", (binary:encode_hex(Hash, lowercase))/binary>>}}
    end.

fates([], Acc) ->
    {ok, lists:reverse(Acc)};
fates([#{contract_name := Name, function := Fun, argument := Arg, value := Value} | Rest], Acc) ->
    maybe
        {ok, #{aaci := AACI}} ?= tx_builder_contracts:get(Name),
        {ok, {ArgDefs, _Returns}} ?= hz_aaci:get_function_signature(AACI, Fun),
        {ok, Def} ?= case lists:keyfind(Arg, 1, ArgDefs) of
                         {_, D} -> {ok, D};
                         false -> {error, {unknown_argument, Fun, Arg}}
                     end,
        {ok, Fate} ?= hz_sophia:parse_literal(Def, Value),
        fates(Rest, [Fate | Acc])
    end.

%% Log entries as the node returns them: #{<<"address">>, <<"topics">>, <<"data">>}.
decode_events(Name, Log) ->
    maybe
        {ok, #{events := Events}} ?= tx_builder_contracts:get(Name),
        ByTopic = maps:from_list([{topic(E), {E, Types}} || {E, Types} <- Events]),
        {ok, [decode(Entry, ByTopic) || Entry <- Log]}
    end.

topic(Name) ->
    {ok, Digest} = eblake2:blake2b(32, Name),
    binary:decode_unsigned(Digest).

decode(#{<<"address">> := Address, <<"topics">> := [First | Indexed], <<"data">> := Data}, ByTopic) ->
    case maps:find(First, ByTopic) of
        {ok, {Event, Types}} ->
            #{event => Event, address => Address, fields => fields(Types, Indexed, payload(Data, Data))};
        error ->
            #{event => null, address => Address, fields => []}
    end.

%% Indexed fields are the word-sized ones, in order; a string field is the payload.
fields([<<"string">> | Types], Indexed, Payload) -> [Payload | fields(Types, Indexed, Payload)];
fields([Type | Types], [Word | Indexed], Payload) -> [word(Type, Word) | fields(Types, Indexed, Payload)];
fields([], _, _) -> [].

word(<<"address">>, Word) -> gmser_api_encoder:encode(account_pubkey, <<Word:256>>);
word(<<"hash">>, Word) -> <<"#", (binary:encode_hex(<<Word:256>>, lowercase))/binary>>;
word(<<"bool">>, Word) -> Word =/= 0;
word(_, Word) -> Word.

%% Encoded text, or the default if it can't be read.
payload(Data, Default) ->
    case gmser_api_encoder:safe_decode(contract_bytearray, Data) of
        {ok, Bytes} -> text(Bytes);
        _ -> Default
    end.

%% A call's function and arguments by name, from the call data of its transaction. Events
%% can't carry records or lists, so a quote's terms are only readable here (ADR 0013).
decode_call(Name, CallData) ->
    maybe
        {ok, #{aaci := AACI = {aaci, _, Specs, _}}} ?= tx_builder_contracts:get(Name),
        {ok, FunId, Args} ?= call_parts(CallData),
        [Fun] ?= [F || F <- maps:keys(Specs), gmb_fate_code:symbol_identifier(list_to_binary(F)) =:= FunId],
        {ok, {ArgDefs, _Returns}} = hz_aaci:get_function_signature(AACI, Fun),
        true ?= length(ArgDefs) =:= length(Args),
        {ok, Named} ?= named(ArgDefs, Args),
        {ok, #{function => list_to_binary(Fun), args => Named}}
    else
        Error = {error, {unknown_contract, _}} -> Error;
        [] -> {error, unknown_function};
        _ -> {error, bad_call_data}
    end.

%% Call data comes from the chain, where anyone can write anything, and the decoder raises
%% errors and exits.
call_parts(CallData) ->
    maybe
        {ok, Bytes} ?= gmser_api_encoder:safe_decode(contract_bytearray, CallData),
        try gmb_fate_encoding:deserialize(Bytes) of
            {tuple, {FunId, {tuple, Args}}} -> {ok, FunId, tuple_to_list(Args)};
            _ -> error
        catch
            _:_ -> error
        end
    end.

%% The arguments by name. One of the wrong type, or too big, matches no json_value clause.
named(ArgDefs, Args) ->
    try {ok, maps:from_list([{list_to_binary(Arg), json_value(Type, Value)}
                             || {{Arg, Type}, Value} <- lists:zip(ArgDefs, Args)])}
    catch _:_ -> error
    end.

%% What a call returned, as JSON; error if it isn't a value of that Sophia type.
decode_value(Type, Encoded) ->
    maybe
        {ok, Bytes} ?= gmser_api_encoder:safe_decode(contract_bytearray, Encoded),
        try {ok, json_value(Type, gmb_fate_encoding:deserialize(Bytes))}
        catch _:_ -> error
        end
    else
        _ -> error
    end.

%% A FATE value as JSON, by its Sophia type: records as objects, None as null, Some(x) as x.
json_value({_, _, Type}, Value) -> json_value(Type, Value);
json_value({record, Members}, {tuple, Values}) ->
    maps:from_list([{list_to_binary(Name), json_value(Type, Value)}
                    || {{Name, Type}, Value} <- lists:zip(Members, tuple_to_list(Values))]);
json_value({tuple, Types}, {tuple, Values}) ->
    [json_value(Type, Value) || {Type, Value} <- lists:zip(Types, tuple_to_list(Values))];
json_value({list, [Type]}, Values) -> [json_value(Type, Value) || Value <- Values];
json_value({variant, Variants}, {variant, _, Tag, Values}) ->
    case {lists:nth(Tag + 1, Variants), tuple_to_list(Values)} of
        {{"None", []}, []} -> null;
        {{"Some", [Type]}, [Value]} -> json_value(Type, Value);
        {{Name, []}, []} -> list_to_binary(Name);
        {{Name, Types}, Fields} ->
            #{list_to_binary(Name) => [json_value(T, V) || {T, V} <- lists:zip(Types, Fields)]}
    end;
json_value(address, {address, Key}) -> gmser_api_encoder:encode(account_pubkey, Key);
json_value(contract, {contract, Key}) -> gmser_api_encoder:encode(contract_pubkey, Key);
json_value({bytes, _}, {bytes, Bytes}) -> <<"#", (binary:encode_hex(Bytes, lowercase))/binary>>;
json_value(string, Value) -> text(Value);
json_value(Type, Value) when is_atom(Type), is_boolean(Value) -> Value;
json_value(Type, Value) when is_atom(Type), is_integer(Value), abs(Value) < ?TOO_BIG -> Value.

%% Anyone can log or send a string that isn't text, which JSON can't carry: shown as hex.
text(Value) ->
    case unicode:characters_to_binary(Value) of
        Value -> Value;
        _ -> <<"#", (binary:encode_hex(Value, lowercase))/binary>>
    end.
