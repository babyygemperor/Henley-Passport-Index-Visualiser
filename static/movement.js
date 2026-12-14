"use strict";

// Separate from the nightly visitor-entry feed. Each rule is directional when
// "to" is present. A missing route means that coverage has not been verified.
const movement = (() => {
    const europe = "AUT BEL BGR HRV CYP CZE DNK EST FIN FRA DEU GRC HUN IRL ITA LVA LTU LUX MLT NLD POL PRT ROU SVK SVN ESP SWE ISL LIE NOR CHE";
    const mercosur = "ARG BOL BRA CHL COL ECU PRY PER URY";
    const southAmerica = mercosur + " GUY SUR VEN";
    const andean = "BOL COL ECU PER";
    // Nationality is sufficient grounds to apply, but moving still needs approval.
    // Use destination lists rather than assuming reciprocal implementation.
    const residence = {
        residence: true,
        name: "MERCOSUR Residence Agreement",
        text: "Eligible nationals can apply for up to two years of temporary residence without a job offer. Residents can work under local law. Permanent residence requires a separate application.",
        url: "https://www.mercosur.int/estatuto-de-la-ciudadania/circulacion-de-personas"
    };
    const agreements = [
        {
            from: europe, to: "LIE", conditional: true,
            name: "Liechtenstein residence quotas",
            text: "Residence permits are limited by quotas. Check eligibility and allocation rules before moving.",
            url: "https://www.llv.li/en/national-administration/migration-and-passport-office/residing-in-liechtenstein"
        },
        {
            from: europe, to: "CHE",
            name: "Switzerland and EU/EFTA countries",
            text: "Residence conditions depend on the purpose and length of stay. Registration or a residence permit may be required.",
            url: "https://www.sem.admin.ch/en/eu-efta-citizens-living-and-working-in-switzerland"
        },
        {
            from: europe,
            name: "European free movement",
            text: "Citizens can generally move and work across the EU, EEA and Switzerland. Longer stays may require registration, employment or evidence of sufficient resources.",
            url: "https://employment-social-affairs.ec.europa.eu/policies-and-activities/moving-working-europe/working-another-eu-country/non-eu-nationals_en"
        },
        {
            from: europe, to: "GUF GLP REU MYT",
            name: "Free movement in the French overseas departments",
            text: "These departments are part of France and the EU, outside the Schengen area. European residence rules apply. Check the requirements for longer stays.",
            url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2651"
        },
        {
            from: "GBR IRL",
            name: "Common Travel Area",
            text: "British and Irish citizens can live and work in each other's country without applying for permission.",
            url: "https://www.gov.uk/guidance/travelling-between-the-uk-and-ireland-isle-of-man-guernsey-or-jersey"
        },
        {
            from: "AUS", to: "NZL",
            name: "Trans-Tasman Travel Arrangement",
            text: "Eligible Australian citizens can receive a New Zealand resident visa on arrival, including the right to work.",
            url: "https://www.immigration.govt.nz/visas/australian-resident-visa/"
        },
        {
            from: "NZL", to: "AUS",
            name: "Trans-Tasman Travel Arrangement",
            text: "Eligible New Zealand citizens can live and work in Australia on a Special Category Visa. Health and character conditions apply.",
            url: "https://www.mfat.govt.nz/en/countries-and-regions/australia-and-pacific/australia/new-zealand-high-commission-to-australia/living-in-australia/moving-to-australia/immigration-status-visa-residency-and-citizenship"
        },
        {
            from: "IND NPL",
            name: "India and Nepal Treaty of Peace and Friendship",
            text: "Article 7 grants reciprocal privileges in movement, residence and trade. Check the local requirements for specific occupations.",
            url: "https://www.mea.gov.in/Portal/LegalTreatiesDoc/NP50B1226.pdf#page=3"
        },
        {
            from: "BHR KWT OMN QAT SAU ARE",
            name: "Gulf Common Market",
            text: "GCC citizens have rights to movement, residence and employment within the Gulf Cooperation Council. Local procedures apply.",
            url: "https://gcc-sg.org/en/MediaCenter/DigitalLibrary/Documents/1274258747.pdf#page=6"
        },
        {
            from: "ATG DMA GRD KNA LCA MSR VCT",
            name: "OECS Economic Union",
            text: "Citizens of participating protocol states can stay indefinitely and access employment in other participating states.",
            url: "https://pressroom.oecs.int/10-facts-about-the-organisation-of-eastern-caribbean-states"
        },
        {
            from: "BRB BLZ DMA VCT",
            name: "CARICOM enhanced cooperation",
            text: "Barbados, Belize, Dominica and Saint Vincent and the Grenadines allow their citizens to live and work indefinitely in each other's countries.",
            url: "https://caricom.org/caricom-highlights-important-progress-in-regional-integration-at-one-year-anniversary-of-free-movement-under-enhanced-cooperation/"
        },
        {
            from: "FSM MHL PLW", to: "USA",
            name: "Compacts of Free Association",
            text: "Eligible citizens admitted under a compact may live and work in the United States indefinitely. Citizenship and admission conditions apply.",
            url: "https://www.uscis.gov/i-9-central/completing-form-i-9/federated-states-of-micronesia-republic-of-the-marshall-islands-and-palau"
        },
        {
            from: "USA", to: "FSM MHL",
            name: "Compacts of Free Association",
            text: "US citizens may be admitted to live and work in Micronesia and the Marshall Islands under the respective compacts.",
            url: "https://www.govinfo.gov/content/pkg/USCODE-2024-title48/html/USCODE-2024-title48-chap18-subchapI-partB-sec1921.htm"
        },
        {
            from: "USA", to: "PLW",
            name: "Compact of Free Association with Palau",
            text: "US citizens may live and work in Palau subject to admission and citizenship conditions under the compact.",
            url: "https://www.govinfo.gov/content/pkg/USCODE-2024-title48/html/USCODE-2024-title48-chap18-subchapII-partA-sec1931.htm"
        },
        {
            from: "ATG BRB BLZ DMA GRD GUY JAM KNA LCA SUR TTO VCT", conditional: true,
            name: "CARICOM free movement of skills",
            text: "Eligible workers in approved categories can seek employment without a work permit. A skills certificate and verification may be required.",
            url: "https://minfor.gov.gy/index.php/csme"
        },
        {
            from: andean, residence: true,
            name: "Andean Migration Statute",
            text: "Citizens of Bolivia, Colombia, Ecuador and Peru can apply for Andean residence for up to two years. Once approved, residents may work or be self-employed. Permanent residence has separate requirements.",
            url: "https://www.comunidadandina.org/normativa-files/uploads/Gaceta_5807_371bc9b736.pdf#page=7"
        },
        {
            ...residence, from: southAmerica, to: "ARG",
            name: "Argentina: MERCOSUR residence by nationality",
            text: "Eligible nationals can apply for two years of renewable temporary residence. Eligibility differs for naturalised citizens. An application and supporting documents are required.",
            url: "https://www.argentina.gob.ar/servicio/obtener-una-residencia-temporaria-por-nacionalidad-mercosur"
        },
        {
            ...residence, from: southAmerica, to: "URY",
            name: "Uruguay: permanent MERCOSUR residence",
            text: "Eligible nationals of MERCOSUR members and associated countries can apply directly for permanent residence. Documentation and approval are required.",
            url: "https://www.gub.uy/tramites/residencia-legal-permanente-mercosur"
        },
        {
            ...residence, from: mercosur, to: "BRA PRY"
        },
        {
            from: "GUY SUR VEN", to: "BRA", residence: true,
            name: "Brazil: residence for nationals of neighbouring countries",
            text: "Eligible citizens of Guyana, Suriname and Venezuela already in Brazil can apply to the Federal Police for residence. This national route is separate from the MERCOSUR agreement and does not replace entry requirements.",
            url: "https://www.gov.br/pf/pt-br/assuntos/imigracao/autorizacao-residencia/autorizacao-de-residencia-para-nacional-de-pais-fronteirico-onde-nao-esteja-em-vigor-o-acordo-de-residencia-para-nacionais-dos-estados-partes-do-mercosul-e-paises-associados"
        },
        {
            ...residence, from: "ARG BOL BRA PRY URY", to: "CHL",
            name: "Chile: MERCOSUR residence by reciprocity",
            text: "Citizens of Argentina, Bolivia, Brazil, Paraguay and Uruguay can apply for temporary residence under this scheme. Chile requires the application to be made from abroad.",
            url: "https://serviciomigraciones.cl/residencia-temporal/subcategorias/reciprocidad-internacional/"
        },
        {
            ...residence, from: "ARG BRA CHL PRY URY", to: "BOL ECU PER"
        },
        {
            ...residence, from: "ARG BRA PRY URY", to: "COL",
            name: "Colombia: MERCOSUR migrant visa",
            text: "Colombia applies reciprocity to its MERCOSUR residence visa. Eligible nationals must apply for the migrant visa before taking up residence and employment.",
            url: "https://www.cancilleria.gov.co/atencion-y-servicio-al-ciudadano/tramites-y-servicios/visa/tipos-de-visa"
        },
        {
            from: "BEN CPV CIV GMB GHA GIN GNB LBR NGA SEN SLE TGO", conditional: true,
            name: "ECOWAS free movement protocol",
            text: "The regional framework covers entry, residence and establishment. Check local permits and implementation before relocating.",
            url: "https://ecowas.int/wp-content/uploads/2024/08/PROTOCOL-RELATING-TO-FREE-MOVEMENT-OF-PERSONS.pdf"
        },
        {
            from: "RUS BLR",
            name: "Russia and Belarus: Union State freedom of movement",
            text: "Article 2 of the bilateral agreement gives citizens of either country the right to move freely and choose where to live in the other. Registration and residence documentation rules still apply.",
            url: "https://www.consultant.ru/document/cons_doc_LAW_79643/14e5060159dc15b965cd14827e564f9862e4c94e/"
        },
        {
            from: "ARM BLR KAZ KGZ RUS", conditional: true,
            name: "Eurasian Economic Union labour mobility",
            text: "Eligible workers can work under a contract without a separate work permit. Registration and stay conditions apply.",
            url: "https://eec.eaeunion.org/upload/iblock/7f4/Eurasian-Economic-Integration.pdf#page=24"
        },
        {
            from: "BDI KEN RWA TZA UGA", conditional: true,
            name: "East African Community Common Market",
            text: "The common market provides for worker mobility. Occupation, permit and residence conditions vary by destination.",
            url: "https://www.eac.int/common-market"
        }
    ];

    // Narrow exceptions (e.g. Liechtenstein) and bilateral treaties take
    // precedence over regional rules, independent of declaration order.
    const routes = new Map();
    for (const rule of agreements) {
        const origins = rule.from.split(" ");
        const destinations = rule.to ? rule.to.split(" ") : origins;
        const scope = origins.length * destinations.length;
        for (const from of origins) {
            for (const to of destinations) {
                if (from === to) continue;
                const route = from + ":" + to;
                const current = routes.get(route);
                if (current?.scope === scope) throw new Error("Ambiguous movement rules for " + route);
                if (!current || scope < current.scope) routes.set(route, {rule, scope});
            }
        }
    }
    return {
        reviewed: "14 Dec 2026",
        lookup: (from, to) => routes.get(from + ":" + to)?.rule
    };
})();
