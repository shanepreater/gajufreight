%% The demo's arbiters (#183): reading their key file, and verifying each on the platform when it
%% isn't already. The chain is passed in, so demo_arbiters_tests.erl can pretend to be it.
-module(demo_arbiters).

-export([new/1, parse/1, ensure/3]).

%% Fictional companies, named as in the designs. The keys let them vote in a dispute later.
-define(COMPANIES, [{<<"Freight Arbitration Desk">>, <<"NL">>, <<"DEMO-0001">>},
                    {<<"Marine Surveyors Guild">>, <<"GB">>, <<"DEMO-0002">>},
                    {<<"Independent Cargo Assessor">>, <<"SG">>, <<"DEMO-0003">>}]).

%% The key file's contents, with a new random value from Random() for each seed and salt.
new(Random) ->
    Hex = fun() -> binary:encode_hex(Random(), lowercase) end,
    [#{<<"name">> => Name, <<"country">> => Country, <<"number">> => Number,
       <<"seed_hex">> => Hex(), <<"salt_hex">> => Hex()} || {Name, Country, Number} <- ?COMPANIES].

%% Every record, or an error: a damaged one is never dropped, which would shrink the panel.
parse(Records) ->
    try
        Arbiters = lists:map(fun record/1, Records),
        Expected = length(?COMPANIES),
        Expected = length(lists:usort([Seed || #{seed := Seed} <- Arbiters])),
        Expected = length(Arbiters),
        {ok, Arbiters}
    catch
        error:_ -> error  % without the reason, which could hold a key
    end.

record(#{<<"name">> := Name, <<"country">> := Country, <<"number">> := Number,
         <<"seed_hex">> := SeedHex, <<"salt_hex">> := SaltHex})
  when is_binary(Name), is_binary(Country), is_binary(Number) ->
    Seed = <<_:32/binary>> = binary:decode_hex(SeedHex),
    Salt = <<_:32/binary>> = binary:decode_hex(SaltHex),
    #{name => Name, country => Country, number => Number, seed => Seed, salt => Salt}.

%% Verifies an arbiter for ValidFor blocks unless the platform already recognises it as exactly
%% this company with the Arbiter role. `matches` is true only while a verification is current.
ensure(Arbiter = #{name := Name, address := Address, commitment := Commitment}, ValidFor,
       #{view := View, verify := Verify, height := Height}) ->
    IsVerified = fun() ->
                     View("matches", [Address | proof(Arbiter)]) =:= {ok, true}
                         andalso View("is_arbiter", [Address]) =:= {ok, true}
                 end,
    case IsVerified() of
        true -> already;
        false ->
            _ = Verify([Address, literal(Commitment), integer_to_list(Height() + ValidFor), "[Arbiter]"]),
            case IsVerified() of
                true -> verified;
                false -> throw({fail, io_lib:format("~ts was verified, but the platform doesn't recognise its details", [Name])})
            end
    end.

proof(#{name := Name, country := Country, number := Number, salt := Salt}) ->
    ["\"" ++ binary_to_list(V) ++ "\"" || V <- [Name, Country, Number]] ++ [literal(Salt)].

literal(Bytes) -> "#" ++ binary_to_list(binary:encode_hex(Bytes, lowercase)).
