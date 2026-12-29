%% Sending transactions to a node and reading the results, on Hakuzaru: shared by the contract
%% replay (contracts/test/replay.escript) and the deploy script (deploy.escript). The scripts
%% compile and load it as they start. Failures are thrown as {fail, Reason}.
-module(chain_tx).

-export([load_libs/1, connect/1, keypair/1, submit/1, posted/1, retry/3, ask/1, balance/1,
         mined/1, lookup/1, dry_run/2, tx_hash/1, nonce_ttl/1, nonce_ttl/2,
         expired/1, answer/1, reason/1, fate_value/1, account_form/1,
         contract_address/1]).

%% The Gajumaru libraries: "zx" for the packages GajuDesk installs, or a build-toolchain.sh build.
load_libs(Libs) -> code:add_paths(ebins(Libs)).

%% Talks to one node ("host:port") from now on, and returns its network's id.
connect(Node) ->
    {ok, _} = application:ensure_all_started(hakuzaru),
    [Host, Port] = string:split(Node, ":", trailing),
    ok = hz:chain_nodes([{Host, list_to_integer(Port)}]),
    ok = hz:timeout(30000),  % public testnet nodes can be slow to answer
    hz:network_id().

%% An account's address and secret key from its 32-byte seed.
keypair(Seed) ->
    #{public := Pub, secret := Sec} = ecu_eddsa:sign_seed_keypair(Seed),
    {binary_to_list(gmser_api_encoder:encode(account_pubkey, Pub)), Sec}.

%% Posts a signed transaction and waits until it's mined. A post whose reply timed out may still
%% have reached the node; its retry is then a duplicate the node refuses, while the original is
%% mined.
submit(Signed) ->
    Hash = case posted(fun() -> hz:post_tx(Signed) end) of
               {ok, H} -> H;
               {rejected, Why} ->
                   Known = tx_hash(Signed),
                   case ask(fun() -> tx(Known) end) of
                       {ok, _} -> Known;
                       _ -> throw({fail, io_lib:format("rejected when posted: ~p", [Why])})
                   end
           end,
    mined(Hash),
    Hash.

%% Posts a transaction. The node sometimes rejects a valid one as "Invalid tx" for a few seconds
%% after the sender's last transactions were mined, so a rejection is retried before it counts.
posted(Post) ->
    retry(fun() ->
              case Post() of
                  {ok, #{"tx_hash" := Hash}} -> {done, {ok, Hash}};
                  Rejected -> {again, {rejected, Rejected}}
              end
          end, 6, 10000).

%% Calls Attempt until it returns {done, Value}, or Tries times, sleeping Ms between; then the
%% last {again, Value}'s value.
retry(Attempt, Tries, Ms) ->
    case Attempt() of
        {done, Value} -> Value;
        {again, Value} when Tries =< 1 -> Value;
        {again, _} -> timer:sleep(Ms), retry(Attempt, Tries - 1, Ms)
    end.

%% A node read, retried when the node times out or errors; "not found" is an answer.
ask(Read) ->
    retry(fun() ->
              case Read() of
                  {ok, _} = Answer -> {done, Answer};
                  {error, "Account not found"} = Answer -> {done, Answer};
                  {error, "Transaction not found"} = Answer -> {done, Answer};
                  Failed -> {again, Failed}
              end
          end, 5, 5000).

%% A failed read inside a trace is reported against that trace (live_step/2).
balance(Address) ->
    case ask(fun() -> hz:acc(Address) end) of
        {ok, #{"balance" := B}} -> B;
        {error, "Account not found"} -> 0;
        Failed -> throw({fail, io_lib:format("balance of ~s: ~p", [Address, Failed])})
    end.

%% A transaction by its hash. Hakuzaru 0.9.1 passes the node's refusal on as if it had succeeded.
tx(Hash) -> answer(hz:tx(Hash)).

answer({ok, #{"reason" := Why}}) -> {error, Why};
answer(Answer) -> Answer.

%% Waits until a transaction is in a microblock: a few seconds when the miner is up, but testnet
%% has gone 17 minutes without one.
mined(Hash) ->
    Found = retry(fun() ->
                      case tx(Hash) of
                          {ok, #{"block_height" := H}} when H > 0 -> {done, ok};
                          _ -> {again, missing}
                      end
                  end, 600, 2000),
    Found =:= ok orelse throw({fail, io_lib:format("~s not mined after 20 minutes", [Hash])}),
    ok.

%% A transaction's {Height, CallInfo} by its hash, waiting for it if it's still pending, or
%% missing if the node doesn't know it. A node that can't be asked is a failure, not a missing.
lookup(Hash) ->
    case ask(fun() -> tx(Hash) end) of
        {error, "Transaction not found"} -> missing;
        {ok, _} ->
            mined(Hash),
            {ok, #{"block_height" := Height}} = ask(fun() -> tx(Hash) end),
            {ok, #{"call_info" := CI}} = ask(fun() -> hz:tx_info(Hash) end),
            {Height, CI};
        Failed -> throw({fail, io_lib:format("couldn't look up ~s: ~p", [Hash, Failed])})
    end.

%% What an unsigned call would return now, from an account the node is told can pay for it.
dry_run(Tx, Caller) ->
    {ok, #{"hash" := Top}} = ask(fun hz:top_block/0),
    Request = #{top => iolist_to_binary(Top), txs => [#{tx => iolist_to_binary(Tx)}],
                accounts => [#{pub_key => list_to_binary(Caller), amount => 1000000000000000000}]},
    case ask(fun() -> hz:dry_run_map(Request) end) of
        {ok, #{"results" := [#{"call_obj" := CI}]}} -> CI;
        Other -> throw({fail, io_lib:format("dry run failed: ~p", [Other])})
    end.

%% A signed transaction's hash, as the node names it.
tx_hash(Signed) ->
    {ok, Bin} = gmser_api_encoder:safe_decode(transaction, iolist_to_binary(Signed)),
    {ok, Hash} = eblake2:blake2b(32, Bin),
    binary_to_list(gmser_api_encoder:encode(tx_hash, Hash)).

%% The next nonce after the last mined one (as the tx-builder does), and a short TTL.
nonce_ttl(Caller) -> nonce_ttl(Caller, 100).

nonce_ttl(Caller, Blocks) ->
    Nonce = case ask(fun() -> hz:acc(Caller) end) of
                {ok, #{"nonce" := N}} -> N + 1;
                {error, "Account not found"} -> 1
            end,
    {ok, Height} = ask(fun hz:top_height/0),
    {Nonce, Height + Blocks}.

%% Whether a transaction with this TTL can no longer be mined.
expired(TTL) ->
    {ok, Height} = ask(fun hz:top_height/0),
    Height > TTL.

reason(RV) ->
    {ok, Bin} = gmser_api_encoder:safe_decode(contract_bytearray, list_to_binary(RV)),
    try gmb_fate_encoding:deserialize(Bin) of
        Text when is_binary(Text) -> binary_to_list(Text);
        Other -> io_lib:format("~p", [Other])
    catch
        _:_ -> binary_to_list(Bin)
    end.

%% A successful call's result; a create returns nothing.
fate_value(RV) ->
    case gmser_api_encoder:safe_decode(contract_bytearray, list_to_binary(RV)) of
        {ok, <<>>} -> none;
        {ok, Bin} -> gmb_fate_encoding:deserialize(Bin)
    end.

%% The same public key in account form, as a contract's address in an `address` position.
account_form(ContractAddress) ->
    {contract_pubkey, Pub} = gmser_api_encoder:decode(list_to_binary(ContractAddress)),
    binary_to_list(gmser_api_encoder:encode(account_pubkey, Pub)).

contract_address(Pub) -> binary_to_list(gmser_api_encoder:encode(contract_pubkey, Pub)).

ebins("zx") ->
    Lib = filename:join(os:getenv("ZOMP_DIR", filename:join(os:getenv("HOME"), ".zx/zomp")), "lib/otpr"),
    Pinned = [{"hakuzaru", "0.9.1"}, {"ec_utils", "1.0.0"}, {"sophia", "9.0.0"}, {"gmbytecode", "3.4.1"},
              {"gmserialization", "0.1.3"}, {"zj", "1.1.0"}, {"base58", "0.1.1"}, {"eblake2", "1.0.1"}],
    [filename:join([Lib, App, Vsn, "ebin"]) || {App, Vsn} <- Pinned];
ebins(Libs) ->
    filelib:wildcard(filename:join([Libs, "lib", "*", "ebin"])).

