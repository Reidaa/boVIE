-- Offers stored before collectors sent ISO codes carry a Business France country name
-- ("CANADA", "États-Unis") or "N/A", and may carry the city "N/A". This migration rewrites each
-- stored offer's countries and cities as parseOfferEvent (packages/offer-events) reads them, so
-- an offer read from NATS and the same offer read from this table agree. The codes below are
-- COUNTRY_CODES; the names are the LEGACY_COUNTRY_NAMES names, folded like foldName: no accents,
-- upper case, and one space for each run of other characters.
-- Each row also gets the content_hash that contentHash computes from its offer.
CREATE TEMPORARY TABLE "country_codes" ("code" text PRIMARY KEY) ON COMMIT DROP;
--> statement-breakpoint
INSERT INTO "country_codes" ("code") VALUES
  ('AD'), ('AE'), ('AF'), ('AG'), ('AI'), ('AL'), ('AM'), ('AN'), ('AO'), ('AQ'), ('AR'), ('AS'), ('AT'), ('AU'), ('AW'), ('AX'),
  ('AZ'), ('BA'), ('BB'), ('BD'), ('BE'), ('BF'), ('BG'), ('BH'), ('BI'), ('BJ'), ('BL'), ('BM'), ('BN'), ('BO'), ('BQ'), ('BR'),
  ('BS'), ('BT'), ('BV'), ('BW'), ('BY'), ('BZ'), ('CA'), ('CC'), ('CD'), ('CF'), ('CG'), ('CH'), ('CI'), ('CK'), ('CL'), ('CM'),
  ('CN'), ('CO'), ('CR'), ('CU'), ('CV'), ('CW'), ('CX'), ('CY'), ('CZ'), ('DE'), ('DJ'), ('DK'), ('DM'), ('DO'), ('DZ'), ('EC'),
  ('EE'), ('EG'), ('EH'), ('ER'), ('ES'), ('ET'), ('FI'), ('FJ'), ('FK'), ('FM'), ('FO'), ('FR'), ('GA'), ('GB'), ('GD'), ('GE'),
  ('GF'), ('GG'), ('GH'), ('GI'), ('GL'), ('GM'), ('GN'), ('GP'), ('GQ'), ('GR'), ('GS'), ('GT'), ('GU'), ('GW'), ('GY'), ('HK'),
  ('HM'), ('HN'), ('HR'), ('HT'), ('HU'), ('ID'), ('IE'), ('IL'), ('IM'), ('IN'), ('IO'), ('IQ'), ('IR'), ('IS'), ('IT'), ('JE'),
  ('JM'), ('JO'), ('JP'), ('KE'), ('KG'), ('KH'), ('KI'), ('KM'), ('KN'), ('KP'), ('KR'), ('KW'), ('KY'), ('KZ'), ('LA'), ('LB'),
  ('LC'), ('LI'), ('LK'), ('LR'), ('LS'), ('LT'), ('LU'), ('LV'), ('LY'), ('MA'), ('MC'), ('MD'), ('ME'), ('MF'), ('MG'), ('MH'),
  ('MK'), ('ML'), ('MM'), ('MN'), ('MO'), ('MP'), ('MQ'), ('MR'), ('MS'), ('MT'), ('MU'), ('MV'), ('MW'), ('MX'), ('MY'), ('MZ'),
  ('NA'), ('NC'), ('NE'), ('NF'), ('NG'), ('NI'), ('NL'), ('NO'), ('NP'), ('NR'), ('NU'), ('NZ'), ('OM'), ('PA'), ('PE'), ('PF'),
  ('PG'), ('PH'), ('PK'), ('PL'), ('PM'), ('PN'), ('PR'), ('PS'), ('PT'), ('PW'), ('PY'), ('QA'), ('RE'), ('RO'), ('RS'), ('RU'),
  ('RW'), ('SA'), ('SB'), ('SC'), ('SD'), ('SE'), ('SG'), ('SH'), ('SI'), ('SJ'), ('SK'), ('SL'), ('SM'), ('SN'), ('SO'), ('SR'),
  ('SS'), ('ST'), ('SV'), ('SX'), ('SY'), ('SZ'), ('TC'), ('TD'), ('TF'), ('TG'), ('TH'), ('TJ'), ('TK'), ('TL'), ('TM'), ('TN'),
  ('TO'), ('TR'), ('TT'), ('TV'), ('TW'), ('TZ'), ('UA'), ('UG'), ('UM'), ('US'), ('UY'), ('UZ'), ('VA'), ('VC'), ('VE'), ('VG'),
  ('VI'), ('VN'), ('VU'), ('WF'), ('WS'), ('XK'), ('YE'), ('YT'), ('ZA'), ('ZM'), ('ZW');
--> statement-breakpoint
CREATE TEMPORARY TABLE "country_names" ("name" text PRIMARY KEY, "code" text NOT NULL) ON COMMIT DROP;
--> statement-breakpoint
INSERT INTO "country_names" ("name", "code") VALUES
  ('EGYPTE', 'EG'),
  ('EL SALVADOR', 'SV'),
  ('EMIRATS ARABES UNIS', 'AE'),
  ('EQUATEUR', 'EC'),
  ('ERYTHREE', 'ER'),
  ('ESPAGNE', 'ES'),
  ('ESTONIE', 'EE'),
  ('ETATS UNIS', 'US'),
  ('BOTSWANA', 'BW'),
  ('BRESIL', 'BR'),
  ('BRUNEI DARUSSALAM', 'BN'),
  ('BULGARIE', 'BG'),
  ('BURKINA FASO', 'BF'),
  ('BURUNDI', 'BI'),
  ('CAMBODGE', 'KH'),
  ('CAMEROUN', 'CM'),
  ('CANADA', 'CA'),
  ('CAP VERT', 'CV'),
  ('CHILI', 'CL'),
  ('ETHIOPIE', 'ET'),
  ('FIDJI', 'FJ'),
  ('FINLANDE', 'FI'),
  ('GABON', 'GA'),
  ('GAMBIE', 'GM'),
  ('GEORGIE', 'GE'),
  ('GHANA', 'GH'),
  ('GRECE', 'GR'),
  ('GRENADE', 'GD'),
  ('GUATEMALA', 'GT'),
  ('GUINEE', 'GN'),
  ('GUINEE EQUATORIALE', 'GQ'),
  ('GUINEE BISSAU', 'GW'),
  ('GUYANA', 'GY'),
  ('HAITI', 'HT'),
  ('HONDURAS', 'HN'),
  ('HONG KONG', 'HK'),
  ('LIBYE', 'LY'),
  ('LIECHTENSTEIN', 'LI'),
  ('LITUANIE', 'LT'),
  ('LUXEMBOURG', 'LU'),
  ('MACAO', 'MO'),
  ('MACEDOINE DU NORD', 'MK'),
  ('MADAGASCAR', 'MG'),
  ('MALAISIE', 'MY'),
  ('MALAWI', 'MW'),
  ('MALDIVES', 'MV'),
  ('MALI', 'ML'),
  ('MALTE', 'MT'),
  ('MAROC', 'MA'),
  ('MAURICE', 'MU'),
  ('MAURITANIE', 'MR'),
  ('MEXIQUE', 'MX'),
  ('MOLDAVIE', 'MD'),
  ('MONACO', 'MC'),
  ('MONGOLIE', 'MN'),
  ('MONTENEGRO', 'ME'),
  ('MOZAMBIQUE', 'MZ'),
  ('MYANMAR BIRMANIE', 'MM'),
  ('NAMIBIE', 'NA'),
  ('NAURU', 'NR'),
  ('NEPAL', 'NP'),
  ('ALBANIE', 'AL'),
  ('ALGERIE', 'DZ'),
  ('ALLEMAGNE', 'DE'),
  ('ANDORRE', 'AD'),
  ('ANGOLA', 'AO'),
  ('ANTIGUA ET BARBUDA', 'AG'),
  ('ARABIE SAOUDITE', 'SA'),
  ('ARGENTINE', 'AR'),
  ('ARMENIE', 'AM'),
  ('AUSTRALIE', 'AU'),
  ('AUTRICHE', 'AT'),
  ('AZERBAIDJAN', 'AZ'),
  ('BAHAMAS', 'BS'),
  ('BAHREIN', 'BH'),
  ('BANGLADESH', 'BD'),
  ('BARBADE', 'BB'),
  ('BELGIQUE', 'BE'),
  ('BELIZE', 'BZ'),
  ('BENIN', 'BJ'),
  ('BHOUTAN', 'BT'),
  ('BIELORUSSIE', 'BY'),
  ('BOLIVIE', 'BO'),
  ('BOSNIE HERZEGOVINE', 'BA'),
  ('NICARAGUA', 'NI'),
  ('NIGER', 'NE'),
  ('NIGERIA', 'NG'),
  ('NORVEGE', 'NO'),
  ('NOUVELLE ZELANDE', 'NZ'),
  ('OMAN', 'OM'),
  ('OUGANDA', 'UG'),
  ('OUZBEKISTAN', 'UZ'),
  ('PAKISTAN', 'PK'),
  ('PALESTINE ETAT DE', 'PS'),
  ('PANAMA', 'PA'),
  ('PAPOUASIE NOUVELLE GUINEE', 'PG'),
  ('PARAGUAY', 'PY'),
  ('PAYS BAS', 'NL'),
  ('PEROU', 'PE'),
  ('PHILIPPINES', 'PH'),
  ('POLOGNE', 'PL'),
  ('PORTUGAL', 'PT'),
  ('QATAR', 'QA'),
  ('REPUBLIQUE CENTRAFRICAINE', 'CF'),
  ('REPUBLIQUE DEMOCRATIQUE DU CONGO', 'CD'),
  ('REPUBLIQUE DOMINICAINE', 'DO'),
  ('TCHEQUIE REPUBLIQUE TCHEQUE', 'CZ'),
  ('ROUMANIE', 'RO'),
  ('FRANCE', 'FR'),
  ('CHINE', 'CN'),
  ('CHYPRE', 'CY'),
  ('COLOMBIE', 'CO'),
  ('COMORES', 'KM'),
  ('CONGO', 'CG'),
  ('COREE DU NORD', 'KP'),
  ('COREE DU SUD', 'KR'),
  ('COSTA RICA', 'CR'),
  ('COTE D IVOIRE', 'CI'),
  ('CROATIE', 'HR'),
  ('CUBA', 'CU'),
  ('DANEMARK', 'DK'),
  ('DJIBOUTI', 'DJ'),
  ('DOMINIQUE', 'DM'),
  ('AFGHANISTAN', 'AF'),
  ('AFRIQUE DU SUD', 'ZA'),
  ('TADJIKISTAN', 'TJ'),
  ('TAIWAN', 'TW'),
  ('TANZANIE', 'TZ'),
  ('TCHAD', 'TD'),
  ('THAILANDE', 'TH'),
  ('TIMOR LESTE TIMOR ORIENTAL', 'TL'),
  ('TOGO', 'TG'),
  ('TONGA', 'TO'),
  ('TRINITE ET TOBAGO', 'TT'),
  ('TUNISIE', 'TN'),
  ('TURKMENISTAN', 'TM'),
  ('TURQUIE', 'TR'),
  ('TUVALU', 'TV'),
  ('UKRAINE', 'UA'),
  ('URUGUAY', 'UY'),
  ('VANUATU', 'VU'),
  ('VENEZUELA', 'VE'),
  ('VIET NAM', 'VN'),
  ('YEMEN', 'YE'),
  ('ZAMBIE', 'ZM'),
  ('ZIMBABWE', 'ZW'),
  ('HONGRIE', 'HU'),
  ('ILES CAIMANS', 'KY'),
  ('ILES SALOMON', 'SB'),
  ('INDE', 'IN'),
  ('INDONESIE', 'ID'),
  ('IRAN', 'IR'),
  ('IRAQ', 'IQ'),
  ('IRLANDE', 'IE'),
  ('ISLANDE', 'IS'),
  ('ISRAEL', 'IL'),
  ('ITALIE', 'IT'),
  ('JAMAIQUE', 'JM'),
  ('JAPON', 'JP'),
  ('JORDANIE', 'JO'),
  ('KAZAKHSTAN', 'KZ'),
  ('KENYA', 'KE'),
  ('KIRGHIZISTAN', 'KG'),
  ('KOSOVO', 'XK'),
  ('KOWEIT', 'KW'),
  ('LAOS', 'LA'),
  ('LESOTHO', 'LS'),
  ('LETTONIE', 'LV'),
  ('LIBAN', 'LB'),
  ('LIBERIA', 'LR'),
  ('ROYAUME UNI', 'GB'),
  ('RUSSIE', 'RU'),
  ('RWANDA', 'RW'),
  ('SAINTE LUCIE', 'LC'),
  ('SAINT KITTS ET NEVIS', 'KN'),
  ('SAINT SIEGE', 'VA'),
  ('SAINT VINCENT ET LES GRENADINES', 'VC'),
  ('SAMOA', 'WS'),
  ('SAO TOME ET PRINCIPE', 'ST'),
  ('SENEGAL', 'SN'),
  ('SERBIE', 'RS'),
  ('SEYCHELLES', 'SC'),
  ('SIERRA LEONE', 'SL'),
  ('SINGAPOUR', 'SG'),
  ('SLOVAQUIE', 'SK'),
  ('SLOVENIE', 'SI'),
  ('SOMALIE', 'SO'),
  ('SOUDAN', 'SD'),
  ('SRI LANKA', 'LK'),
  ('SUEDE', 'SE'),
  ('SUISSE', 'CH'),
  ('SURINAME', 'SR'),
  ('ESWATINI SWAZILAND', 'SZ'),
  ('SYRIE', 'SY'),
  ('ANTARCTIQUE', 'AQ'),
  ('ANTILLES NEERLANDAISES', 'AN'),
  ('ARUBA', 'AW'),
  ('BERMUDES', 'BM'),
  ('BONAIRE SAINT EUSTACHE ET SABA', 'BQ'),
  ('CURACAO', 'CW'),
  ('GEORGIE DU SUD ET LES ILES SANDWICH DU SUD', 'GS'),
  ('GIBRALTAR', 'GI'),
  ('GROENLAND', 'GL'),
  ('GUAM', 'GU'),
  ('GUERNESEY', 'GG'),
  ('ILE BOUVET', 'BV'),
  ('ILE CHRISTMAS', 'CX'),
  ('ILE DE MAN', 'IM'),
  ('ILE HEARD ET ILES MACDONALD', 'HM'),
  ('ILE NORFOLK', 'NF'),
  ('ILES ALAND', 'AX'),
  ('ILES COCOS KEELING', 'CC'),
  ('ILES COOK', 'CK'),
  ('ILES FALKLAND', 'FK'),
  ('ILES FEROE', 'FO'),
  ('ILES MARIANNES DU NORD', 'MP'),
  ('ILES MARSHALL', 'MH'),
  ('ILES MINEURES ELOIGNEES DES ETATS UNIS', 'UM'),
  ('ILES TURKS ET CAICOS', 'TC'),
  ('ILES VIERGES BRITANNIQUES', 'VG'),
  ('ILES VIERGES DES ETATS UNIS', 'VI'),
  ('JERSEY', 'JE'),
  ('KIRIBATI', 'KI'),
  ('MICRONESIE', 'FM'),
  ('MONTSERRAT', 'MS'),
  ('PALAOS', 'PW'),
  ('PITCAIRN', 'PN'),
  ('PORTO RICO', 'PR'),
  ('SAHARA OCCIDENTAL', 'EH'),
  ('SAINT MARTIN PARTIE NEERLANDAISE', 'SX'),
  ('SAINTE HELENE', 'SH'),
  ('SAINT MARIN', 'SM'),
  ('SAMOA AMERICAINES', 'AS'),
  ('SOUDAN DU SUD', 'SS'),
  ('SVALBARD ET ILE JAN MAYEN', 'SJ'),
  ('TERRITOIRE BRITANNIQUE DE L OCEAN INDIEN', 'IO'),
  ('TOKELAU', 'TK');
--> statement-breakpoint
-- countryCode: a known two-letter code in any case, else a folded country name, else "".
-- The first class is JavaScript's whitespace; the second holds the Unicode blocks of
-- combining diacritical marks.
CREATE FUNCTION pg_temp.country_code("value" text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN "trimmed" ~ '^[A-Za-z]{2}$' THEN
      COALESCE((SELECT "code" FROM "country_codes" WHERE "code" = upper("trimmed")), '')
    ELSE COALESCE((
      SELECT "code" FROM "country_names"
      WHERE "name" = btrim(regexp_replace(
        upper(regexp_replace(normalize("trimmed", NFD), '[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]', '', 'g')),
        '[^A-Z]+', ' ', 'g'))
    ), '')
  END
  FROM (SELECT regexp_replace(COALESCE("value", ''), '^[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$', '', 'g') AS "trimmed") AS "input"
$$;
--> statement-breakpoint
-- cleanCity: each run of JavaScript whitespace becomes one space, and "N/A" becomes "".
CREATE FUNCTION pg_temp.clean_city("value" text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN "city" = 'N/A' THEN '' ELSE "city" END
  FROM (SELECT btrim(regexp_replace(COALESCE("value", ''), '[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', ' ', 'g'), ' ') AS "city") AS "input"
$$;
--> statement-breakpoint
-- The offer with its country, city and locations (when present) as the event parser reads them.
CREATE FUNCTION pg_temp.migrated_offer("offer" jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT "offer"
    || jsonb_build_object(
      'country', pg_temp.country_code("offer"->>'country'),
      'city', pg_temp.clean_city("offer"->>'city'))
    || CASE WHEN jsonb_typeof("offer"->'locations') = 'array' THEN jsonb_build_object('locations', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'country', pg_temp.country_code("place"->>'country'),
        'city', pg_temp.clean_city("place"->>'city')) ORDER BY "position"), '[]')
      FROM jsonb_array_elements("offer"->'locations') WITH ORDINALITY AS "places" ("place", "position")))
    ELSE '{}' END
$$;
--> statement-breakpoint
-- contentHash: SHA-256 of the offer as compact JSON, in the field order of offerPayload.
CREATE FUNCTION pg_temp.content_hash("offer" jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(
    '{"title":' || to_json("offer"->>'title')::text
    || ',"organization":' || to_json("offer"->>'organization')::text
    || ',"country":' || to_json("offer"->>'country')::text
    || ',"city":' || to_json("offer"->>'city')::text
    || ',"url":' || to_json("offer"->>'url')::text
    || ',"fields":[' || COALESCE((
      SELECT string_agg(
        '{"name":' || to_json("field"->>'name')::text
        || ',"value":' || to_json("field"->>'value')::text
        || ',"inline":' || COALESCE(("field"->'inline')::text, 'true') || '}',
        ',' ORDER BY "position")
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof("offer"->'fields') = 'array' THEN "offer"->'fields' ELSE '[]'::jsonb END
      ) WITH ORDINALITY AS "fields" ("field", "position")
    ), '') || ']'
    || CASE WHEN jsonb_typeof("offer"->'locations') = 'array' AND jsonb_array_length("offer"->'locations') > 1 THEN ',"locations":[' || (
      SELECT string_agg(
        '{"country":' || to_json("place"->>'country')::text
        || ',"city":' || to_json("place"->>'city')::text || '}',
        ',' ORDER BY "position")
      FROM jsonb_array_elements("offer"->'locations') WITH ORDINALITY AS "places" ("place", "position")
    ) || ']' ELSE '' END
    || '}',
    'UTF8')), 'hex')
$$;
--> statement-breakpoint
UPDATE "offers" SET "payload" = "migrated"."payload", "content_hash" = pg_temp.content_hash("migrated"."payload"->'offer')
FROM (
  SELECT "source_offer_id", jsonb_set("payload", '{offer}', pg_temp.migrated_offer("payload"->'offer')) AS "payload"
  FROM "offers"
) AS "migrated"
WHERE "offers"."source_offer_id" = "migrated"."source_offer_id"
  AND ("offers"."payload" <> "migrated"."payload"
    OR "offers"."content_hash" <> pg_temp.content_hash("migrated"."payload"->'offer'));
--> statement-breakpoint
DROP FUNCTION pg_temp.migrated_offer(jsonb), pg_temp.country_code(text), pg_temp.clean_city(text), pg_temp.content_hash(jsonb);
--> statement-breakpoint
-- A pull request environment added this constraint with an earlier rule; replace it there.
ALTER TABLE "offers" DROP CONSTRAINT IF EXISTS "offers_country_iso";
--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_country_iso" CHECK ((jsonb_build_array("offers"."payload"->'offer'->'country') || jsonb_path_query_array("offers"."payload", '$.offer.locations[*].country')) <@ '["","AD","AE","AF","AG","AI","AL","AM","AN","AO","AQ","AR","AS","AT","AU","AW","AX","AZ","BA","BB","BD","BE","BF","BG","BH","BI","BJ","BL","BM","BN","BO","BQ","BR","BS","BT","BV","BW","BY","BZ","CA","CC","CD","CF","CG","CH","CI","CK","CL","CM","CN","CO","CR","CU","CV","CW","CX","CY","CZ","DE","DJ","DK","DM","DO","DZ","EC","EE","EG","EH","ER","ES","ET","FI","FJ","FK","FM","FO","FR","GA","GB","GD","GE","GF","GG","GH","GI","GL","GM","GN","GP","GQ","GR","GS","GT","GU","GW","GY","HK","HM","HN","HR","HT","HU","ID","IE","IL","IM","IN","IO","IQ","IR","IS","IT","JE","JM","JO","JP","KE","KG","KH","KI","KM","KN","KP","KR","KW","KY","KZ","LA","LB","LC","LI","LK","LR","LS","LT","LU","LV","LY","MA","MC","MD","ME","MF","MG","MH","MK","ML","MM","MN","MO","MP","MQ","MR","MS","MT","MU","MV","MW","MX","MY","MZ","NA","NC","NE","NF","NG","NI","NL","NO","NP","NR","NU","NZ","OM","PA","PE","PF","PG","PH","PK","PL","PM","PN","PR","PS","PT","PW","PY","QA","RE","RO","RS","RU","RW","SA","SB","SC","SD","SE","SG","SH","SI","SJ","SK","SL","SM","SN","SO","SR","SS","ST","SV","SX","SY","SZ","TC","TD","TF","TG","TH","TJ","TK","TL","TM","TN","TO","TR","TT","TV","TW","TZ","UA","UG","UM","US","UY","UZ","VA","VC","VE","VG","VI","VN","VU","WF","WS","XK","YE","YT","ZA","ZM","ZW"]'::jsonb AND jsonb_array_length(jsonb_path_query_array("offers"."payload", '$.offer.locations[*].country')) = jsonb_array_length(COALESCE("offers"."payload"->'offer'->'locations', '[]'::jsonb)));