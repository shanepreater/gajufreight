%%% @doc Checks a wallet's answer before the relay submits it (ADR 0012, threat model T2):
%%% it must hold exactly the transaction we built, signed once, by the expected account,
%%% for the expected network. Needs no node, and no keys.
-module(tx_builder_signed).

-export([check/1]).

%% The order of ed25519's group. Adding it to a signature's S gives a second valid form with
%% another hash, so only the form with S below it is accepted (RFC 8032, 5.1.7).
-define(ORDER, ((1 bsl 252) + 27742317777372353535851937790883648493)).

%% Returns the signed transaction's hash, or why it's refused. A refusal is a result, not a
%% request error, so the caller can't mistake "couldn't check" for "checked and refused".
check(#{unsigned := Unsigned, signed := Signed, signer := Signer, network_id := NetworkID}) ->
    maybe
        {built, {ok, Built}} ?= {built, decode(transaction, Unsigned)},
        {signer, {ok, PubKey}} ?= {signer, decode(account_pubkey, Signer)},
        {signed, {ok, Bytes}} ?= {signed, decode(transaction, Signed)},
        {ok, Signature, Inner} ?= unwrap(Bytes),
        {same, true} ?= {same, Inner =:= Built},
        {ok, InnerHash} = eblake2:blake2b(32, Inner),
        <<_:32/binary, S:256/little>> = Signature,
        true ?= S < ?ORDER,
        true ?= verifies(Signature, <<NetworkID/binary, InnerHash/binary>>, PubKey),
        {ok, Hash} = eblake2:blake2b(32, Bytes),
        {ok, #{valid => true, tx_hash => gmser_api_encoder:encode(tx_hash, Hash)}}
    else
        {built, _} -> {error, {bad_field, unsigned}};
        {signer, _} -> {error, {bad_field, signer}};
        {signed, _} -> refused(<<"MALFORMED">>);
        malformed -> refused(<<"MALFORMED">>);
        {same, false} -> refused(<<"TX_CHANGED">>);
        false -> refused(<<"BAD_SIGNATURE">>)
    end.

refused(Reason) -> {ok, #{valid => false, reason => Reason}}.

%% The library raises, rather than returning false, when R isn't a point on the curve.
verifies(Signature, Message, PubKey) ->
    try ecu_eddsa:sign_verify_detached(Signature, Message, PubKey)
    catch error:xrecover_failed -> false
    end.

decode(Type, Encoded) -> gmser_api_encoder:safe_decode(Type, Encoded).

%% The signature and the transaction inside. The bytes come from outside, and the
%% deserialiser raises on anything that isn't a signed transaction.
unwrap(Bytes) ->
    Template = [{signatures, [binary]}, {transaction, binary}],
    try gmser_chain_objects:deserialize(signed_tx, 1, Template, Bytes) of
        [{signatures, [Signature]}, {transaction, Inner}] when byte_size(Signature) =:= 64 ->
            {ok, Signature, Inner};
        _ ->
            malformed
    catch
        error:_ -> malformed
    end.
