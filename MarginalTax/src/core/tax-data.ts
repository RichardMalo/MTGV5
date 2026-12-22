/**
 * True Marginal Tax — Official 2026 & 2027 Canadian Federal, Provincial, and Territorial Tax Schedules.
 *
 * Sources: Canada Revenue Agency (CRA) indexation tables (2.0% for 2026; 2.6% for 2027),
 * Revenu Québec 2026/2027 indexation (3.15% for 2027), Provincial Ministries of Finance,
 * and TaxTips.ca verified statutory schedules.
 *
 * Notes on key 2026 & 2027 legislative changes reflected here:
 * - Federal lowest tax rate reduced to 14.00% (effective full-year 2026 & 2027).
 * - Proposed capital gains inclusion increase cancelled; remains 50% for 2026 & 2027.
 * - British Columbia Budget 2026 raised lowest rate to 5.60% and paused indexation for 2027–2030.
 * - Alberta 8.00% first bracket ($61,200 in 2026; $62,424 in 2027 under 2% indexation cap).
 * - Manitoba indexation paused ($47k / $100k brackets, $15,780 BPA phased out $200k–$400k).
 * - Ontario 2027 non-eligible DTC reduced from 2.9863% to 1.9863% (Bill 97).
 * - Quebec 2027 non-eligible DTC reduced from 3.42% to 2.69%; 16.5% federal abatement applies.
 * - PEI added 20.00% bracket over $200,000 (brackets unindexed for 2026 & 2027).
 * - Newfoundland & Labrador 2027 BPA raised to $15,495 with 3.3% bracket indexation.
 */

import { FederalYearConfig, ProvinceCode, ProvinceYearConfig, TaxYear } from './types.js';

/** Display order matching standard Canadian West-to-East + Territories tables. */
export const TAX_PROVINCE_ORDER: readonly ProvinceCode[] = [
  'BC',
  'AB',
  'SK',
  'MB',
  'ON',
  'QC',
  'NB',
  'NS',
  'PE',
  'NL',
  'NT',
  'YT',
  'NU'
] as const;

export const TAX_YEARS: readonly TaxYear[] = [2026, 2027] as const;

export const TAX_FEDERAL_CONFIG: Record<TaxYear, FederalYearConfig> = {
  2026: {
    year: 2026,
    indexationPct: 2.0,
    brackets: [
      { min: 0, max: 58_523, rate: 0.14 },
      { min: 58_523, max: 117_045, rate: 0.205 },
      { min: 117_045, max: 181_440, rate: 0.26 },
      { min: 181_440, max: 258_482, rate: 0.29 },
      { min: 258_482, max: Infinity, rate: 0.33 }
    ],
    bpa: {
      max: 16_452,
      min: 14_829,
      phaseoutStart: 181_440,
      phaseoutEnd: 258_482,
      creditRate: 0.14
    },
    canadaEmploymentMax: 1_501,
    rrspDollarLimit: 33_810,
    capitalGainsInclusion: 0.5,
    eligibleDivGrossUp: 1.38,
    eligibleDivCredit: 0.150198,
    nonEligibleDivGrossUp: 1.15,
    nonEligibleDivCredit: 0.090301
  },
  2027: {
    year: 2027,
    indexationPct: 2.6,
    brackets: [
      { min: 0, max: 60_044, rate: 0.14 },
      { min: 60_044, max: 120_088, rate: 0.205 },
      { min: 120_088, max: 186_157, rate: 0.26 },
      { min: 186_157, max: 265_203, rate: 0.29 },
      { min: 265_203, max: Infinity, rate: 0.33 }
    ],
    bpa: {
      max: 16_879,
      min: 15_214,
      phaseoutStart: 186_157,
      phaseoutEnd: 265_203,
      creditRate: 0.14
    },
    canadaEmploymentMax: 1_540,
    rrspDollarLimit: 35_390,
    capitalGainsInclusion: 0.5,
    eligibleDivGrossUp: 1.38,
    eligibleDivCredit: 0.150198,
    nonEligibleDivGrossUp: 1.15,
    nonEligibleDivCredit: 0.090301
  }
};

const flatBpa = (amount: number, creditRate: number) => ({
  max: amount,
  min: amount,
  phaseoutStart: Infinity,
  phaseoutEnd: Infinity,
  creditRate
});

export const TAX_PROVINCE_CONFIG: Record<TaxYear, Record<ProvinceCode, ProvinceYearConfig>> = {
  2026: {
    BC: {
      code: 'BC',
      name: 'British Columbia',
      shortName: 'B.C.',
      year: 2026,
      indexationNote: 'BC Budget 2026 set the lowest bracket to 5.60% and paused indexation for 2027–2030.',
      brackets: [
        { min: 0, max: 50_363, rate: 0.056 },
        { min: 50_363, max: 100_728, rate: 0.077 },
        { min: 100_728, max: 115_648, rate: 0.105 },
        { min: 115_648, max: 140_430, rate: 0.1229 },
        { min: 140_430, max: 190_405, rate: 0.147 },
        { min: 190_405, max: 265_545, rate: 0.168 },
        { min: 265_545, max: Infinity, rate: 0.205 }
      ],
      bpa: flatBpa(13_216, 0.056),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.12,
      nonEligibleDivCredit: 0.0196
    },
    AB: {
      code: 'AB',
      name: 'Alberta',
      shortName: 'Alta.',
      year: 2026,
      indexationNote: 'Includes Alberta’s 8.00% first bracket with annual indexation capped at 2.0%.',
      brackets: [
        { min: 0, max: 61_200, rate: 0.08 },
        { min: 61_200, max: 154_259, rate: 0.10 },
        { min: 154_259, max: 185_111, rate: 0.12 },
        { min: 185_111, max: 246_813, rate: 0.13 },
        { min: 246_813, max: 370_220, rate: 0.14 },
        { min: 370_220, max: Infinity, rate: 0.15 }
      ],
      bpa: flatBpa(22_769, 0.08),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.0812,
      nonEligibleDivCredit: 0.0218
    },
    SK: {
      code: 'SK',
      name: 'Saskatchewan',
      shortName: 'Sask.',
      year: 2026,
      indexationNote: 'Indexed at the 2.0% federal CPI factor with enhanced provincial BPA ($20,381).',
      brackets: [
        { min: 0, max: 54_532, rate: 0.105 },
        { min: 54_532, max: 155_805, rate: 0.125 },
        { min: 155_805, max: Infinity, rate: 0.145 }
      ],
      bpa: flatBpa(20_381, 0.105),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.11,
      nonEligibleDivCredit: 0.02519
    },
    MB: {
      code: 'MB',
      name: 'Manitoba',
      shortName: 'Man.',
      year: 2026,
      indexationNote: 'Brackets ($47k / $100k) paused; $15,780 BPA phases down to $0 between $200k and $400k.',
      brackets: [
        { min: 0, max: 47_000, rate: 0.108 },
        { min: 47_000, max: 100_000, rate: 0.1275 },
        { min: 100_000, max: Infinity, rate: 0.174 }
      ],
      bpa: {
        max: 15_780,
        min: 0,
        phaseoutStart: 200_000,
        phaseoutEnd: 400_000,
        creditRate: 0.108
      },
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.08,
      nonEligibleDivCredit: 0.007835
    },
    ON: {
      code: 'ON',
      name: 'Ontario',
      shortName: 'Ont.',
      year: 2026,
      indexationNote: '1.9% Ontario CPI indexation on lower brackets & surtax; $150k / $220k brackets unindexed.',
      brackets: [
        { min: 0, max: 53_891, rate: 0.0505 },
        { min: 53_891, max: 107_785, rate: 0.0915 },
        { min: 107_785, max: 150_000, rate: 0.1116 },
        { min: 150_000, max: 220_000, rate: 0.1216 },
        { min: 220_000, max: Infinity, rate: 0.1316 }
      ],
      bpa: flatBpa(12_989, 0.0505),
      surtax: [
        { threshold: 5_818, rate: 0.20 },
        { threshold: 7_446, rate: 0.36 }
      ],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.10,
      nonEligibleDivCredit: 0.029863,
      hasOntarioHealthPremium: true
    },
    QC: {
      code: 'QC',
      name: 'Quebec',
      shortName: 'Que.',
      year: 2026,
      indexationNote: 'Separate Revenu Québec return; residents receive a 16.5% federal tax abatement.',
      brackets: [
        { min: 0, max: 54_345, rate: 0.14 },
        { min: 54_345, max: 108_680, rate: 0.19 },
        { min: 108_680, max: 132_245, rate: 0.24 },
        { min: 132_245, max: Infinity, rate: 0.2575 }
      ],
      bpa: flatBpa(18_952, 0.14),
      surtax: [],
      federalAbatementRate: 0.165,
      eligibleDivCredit: 0.117,
      nonEligibleDivCredit: 0.0342
    },
    NB: {
      code: 'NB',
      name: 'New Brunswick',
      shortName: 'N.B.',
      year: 2026,
      indexationNote: 'Indexed at the 2.0% federal CPI factor across all four brackets.',
      brackets: [
        { min: 0, max: 52_333, rate: 0.094 },
        { min: 52_333, max: 104_666, rate: 0.14 },
        { min: 104_666, max: 193_861, rate: 0.16 },
        { min: 193_861, max: Infinity, rate: 0.195 }
      ],
      bpa: flatBpa(13_664, 0.094),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.14,
      nonEligibleDivCredit: 0.0275
    },
    NS: {
      code: 'NS',
      name: 'Nova Scotia',
      shortName: 'N.S.',
      year: 2026,
      indexationNote: 'Indexed annually to Nova Scotia CPI; top 21.00% rate applies above $157,124.',
      brackets: [
        { min: 0, max: 30_995, rate: 0.0879 },
        { min: 30_995, max: 61_991, rate: 0.1495 },
        { min: 61_991, max: 97_417, rate: 0.1667 },
        { min: 97_417, max: 157_124, rate: 0.175 },
        { min: 157_124, max: Infinity, rate: 0.21 }
      ],
      bpa: flatBpa(11_932, 0.0879),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.0885,
      nonEligibleDivCredit: 0.015
    },
    PE: {
      code: 'PE',
      name: 'Prince Edward Island',
      shortName: 'P.E.I.',
      year: 2026,
      indexationNote: 'Six-tier schedule including the 20.00% bracket above $200,000; brackets are not indexed.',
      brackets: [
        { min: 0, max: 33_928, rate: 0.095 },
        { min: 33_928, max: 65_820, rate: 0.1347 },
        { min: 65_820, max: 106_890, rate: 0.166 },
        { min: 106_890, max: 142_520, rate: 0.1762 },
        { min: 142_520, max: 200_000, rate: 0.19 },
        { min: 200_000, max: Infinity, rate: 0.20 }
      ],
      bpa: flatBpa(15_000, 0.095),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.105,
      nonEligibleDivCredit: 0.013
    },
    NL: {
      code: 'NL',
      name: 'Newfoundland & Labrador',
      shortName: 'N.L.',
      year: 2026,
      indexationNote: 'Eight provincial tiers reaching 21.80% above $1,141,275; BPA enhanced to $13,094.',
      brackets: [
        { min: 0, max: 44_678, rate: 0.087 },
        { min: 44_678, max: 89_354, rate: 0.145 },
        { min: 89_354, max: 159_528, rate: 0.158 },
        { min: 159_528, max: 223_340, rate: 0.178 },
        { min: 223_340, max: 285_319, rate: 0.198 },
        { min: 285_319, max: 570_638, rate: 0.208 },
        { min: 570_638, max: 1_141_275, rate: 0.213 },
        { min: 1_141_275, max: Infinity, rate: 0.218 }
      ],
      bpa: flatBpa(13_094, 0.087),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.063,
      nonEligibleDivCredit: 0.032
    },
    NT: {
      code: 'NT',
      name: 'Northwest Territories',
      shortName: 'N.W.T.',
      year: 2026,
      indexationNote: 'Indexed at the 2.0% federal CPI factor; territorial BPA of $18,198.',
      brackets: [
        { min: 0, max: 53_003, rate: 0.059 },
        { min: 53_003, max: 106_009, rate: 0.086 },
        { min: 106_009, max: 172_346, rate: 0.122 },
        { min: 172_346, max: Infinity, rate: 0.1405 }
      ],
      bpa: flatBpa(18_198, 0.059),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.115,
      nonEligibleDivCredit: 0.06
    },
    YT: {
      code: 'YT',
      name: 'Yukon',
      shortName: 'Yukon',
      year: 2026,
      indexationNote: 'Mirrors federal brackets & full enhanced BPA up to $181,440 (phased out to $258,482); top 15.00% tier over $500k.',
      brackets: [
        { min: 0, max: 58_523, rate: 0.064 },
        { min: 58_523, max: 117_045, rate: 0.09 },
        { min: 117_045, max: 181_440, rate: 0.109 },
        { min: 181_440, max: 500_000, rate: 0.128 },
        { min: 500_000, max: Infinity, rate: 0.15 }
      ],
      bpa: {
        max: 16_452,
        min: 14_829,
        phaseoutStart: 181_440,
        phaseoutEnd: 258_482,
        creditRate: 0.064
      },
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.1202,
      nonEligibleDivCredit: 0.0067
    },
    NU: {
      code: 'NU',
      name: 'Nunavut',
      shortName: 'Nunavut',
      year: 2026,
      indexationNote: 'Lowest territorial rates in Canada (4.00%–11.50%) and $19,659 BPA, indexed at 2.0%.',
      brackets: [
        { min: 0, max: 55_801, rate: 0.04 },
        { min: 55_801, max: 111_602, rate: 0.07 },
        { min: 111_602, max: 181_439, rate: 0.09 },
        { min: 181_439, max: Infinity, rate: 0.115 }
      ],
      bpa: flatBpa(19_659, 0.04),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.0551,
      nonEligibleDivCredit: 0.0261
    }
  },
  2027: {
    BC: {
      code: 'BC',
      name: 'British Columbia',
      shortName: 'B.C.',
      year: 2027,
      indexationNote: 'BC provincial bracket & BPA indexation is paused for 2027–2030; federal brackets still index +2.6%.',
      brackets: [
        { min: 0, max: 50_363, rate: 0.056 },
        { min: 50_363, max: 100_728, rate: 0.077 },
        { min: 100_728, max: 115_648, rate: 0.105 },
        { min: 115_648, max: 140_430, rate: 0.1229 },
        { min: 140_430, max: 190_405, rate: 0.147 },
        { min: 190_405, max: 265_545, rate: 0.168 },
        { min: 265_545, max: Infinity, rate: 0.205 }
      ],
      bpa: flatBpa(13_216, 0.056),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.12,
      nonEligibleDivCredit: 0.0196
    },
    AB: {
      code: 'AB',
      name: 'Alberta',
      shortName: 'Alta.',
      year: 2027,
      indexationNote: 'Indexed by 2.0% cap for 2027 (BPA rises to $23,225; first 8.00% bracket expands to $62,424).',
      brackets: [
        { min: 0, max: 62_424, rate: 0.08 },
        { min: 62_424, max: 157_344, rate: 0.10 },
        { min: 157_344, max: 188_813, rate: 0.12 },
        { min: 188_813, max: 251_750, rate: 0.13 },
        { min: 251_750, max: 377_625, rate: 0.14 },
        { min: 377_625, max: Infinity, rate: 0.15 }
      ],
      bpa: flatBpa(23_225, 0.08),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.0812,
      nonEligibleDivCredit: 0.0218
    },
    SK: {
      code: 'SK',
      name: 'Saskatchewan',
      shortName: 'Sask.',
      year: 2027,
      indexationNote: 'Indexed at 2.6% federal CPI plus statutory BPA enhancement to $21,411.',
      brackets: [
        { min: 0, max: 55_950, rate: 0.105 },
        { min: 55_950, max: 159_856, rate: 0.125 },
        { min: 159_856, max: Infinity, rate: 0.145 }
      ],
      bpa: flatBpa(21_411, 0.105),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.11,
      nonEligibleDivCredit: 0.02519
    },
    MB: {
      code: 'MB',
      name: 'Manitoba',
      shortName: 'Man.',
      year: 2027,
      indexationNote: 'Provincial brackets & $15,780 BPA remain paused; federal brackets index +2.6%.',
      brackets: [
        { min: 0, max: 47_000, rate: 0.108 },
        { min: 47_000, max: 100_000, rate: 0.1275 },
        { min: 100_000, max: Infinity, rate: 0.174 }
      ],
      bpa: {
        max: 15_780,
        min: 0,
        phaseoutStart: 200_000,
        phaseoutEnd: 400_000,
        creditRate: 0.108
      },
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.08,
      nonEligibleDivCredit: 0.007835
    },
    ON: {
      code: 'ON',
      name: 'Ontario',
      shortName: 'Ont.',
      year: 2027,
      indexationNote: '2.1% Ontario CPI indexation on lower brackets & surtax; non-eligible DTC drops to 1.9863%.',
      brackets: [
        { min: 0, max: 55_023, rate: 0.0505 },
        { min: 55_023, max: 110_049, rate: 0.0915 },
        { min: 110_049, max: 150_000, rate: 0.1116 },
        { min: 150_000, max: 220_000, rate: 0.1216 },
        { min: 220_000, max: Infinity, rate: 0.1316 }
      ],
      bpa: flatBpa(13_261, 0.0505),
      surtax: [
        { threshold: 5_940, rate: 0.20 },
        { threshold: 7_603, rate: 0.36 }
      ],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.10,
      nonEligibleDivCredit: 0.019863,
      hasOntarioHealthPremium: true
    },
    QC: {
      code: 'QC',
      name: 'Quebec',
      shortName: 'Que.',
      year: 2027,
      indexationNote: '3.15% Revenu Québec indexation (BPA $19,549); proposed non-eligible DTC adjusts to 2.69%; 16.5% federal abatement.',
      brackets: [
        { min: 0, max: 56_055, rate: 0.14 },
        { min: 56_055, max: 112_105, rate: 0.19 },
        { min: 112_105, max: 136_410, rate: 0.24 },
        { min: 136_410, max: Infinity, rate: 0.2575 }
      ],
      bpa: flatBpa(19_549, 0.14),
      surtax: [],
      federalAbatementRate: 0.165,
      eligibleDivCredit: 0.117,
      nonEligibleDivCredit: 0.0269
    },
    NB: {
      code: 'NB',
      name: 'New Brunswick',
      shortName: 'N.B.',
      year: 2027,
      indexationNote: 'Indexed at the 2.6% federal CPI factor (BPA rises to $14,019).',
      brackets: [
        { min: 0, max: 53_693, rate: 0.094 },
        { min: 53_693, max: 107_388, rate: 0.14 },
        { min: 107_388, max: 198_902, rate: 0.16 },
        { min: 198_902, max: Infinity, rate: 0.195 }
      ],
      bpa: flatBpa(14_019, 0.094),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.14,
      nonEligibleDivCredit: 0.0275
    },
    NS: {
      code: 'NS',
      name: 'Nova Scotia',
      shortName: 'N.S.',
      year: 2027,
      indexationNote: 'Indexed by 3.5% Nova Scotia CPI (BPA rises to $12,350; top 21.00% tier starts at $162,624).',
      brackets: [
        { min: 0, max: 32_080, rate: 0.0879 },
        { min: 32_080, max: 64_160, rate: 0.1495 },
        { min: 64_160, max: 100_827, rate: 0.1667 },
        { min: 100_827, max: 162_624, rate: 0.175 },
        { min: 162_624, max: Infinity, rate: 0.21 }
      ],
      bpa: flatBpa(12_350, 0.0879),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.0885,
      nonEligibleDivCredit: 0.015
    },
    PE: {
      code: 'PE',
      name: 'Prince Edward Island',
      shortName: 'P.E.I.',
      year: 2027,
      indexationNote: 'PEI brackets and $15,000 BPA are unindexed for 2027; federal brackets index +2.6%.',
      brackets: [
        { min: 0, max: 33_928, rate: 0.095 },
        { min: 33_928, max: 65_820, rate: 0.1347 },
        { min: 65_820, max: 106_890, rate: 0.166 },
        { min: 106_890, max: 142_520, rate: 0.1762 },
        { min: 142_520, max: 200_000, rate: 0.19 },
        { min: 200_000, max: Infinity, rate: 0.20 }
      ],
      bpa: flatBpa(15_000, 0.095),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.105,
      nonEligibleDivCredit: 0.013
    },
    NL: {
      code: 'NL',
      name: 'Newfoundland & Labrador',
      shortName: 'N.L.',
      year: 2027,
      indexationNote: '3.3% NL indexation plus enhanced BPA rising to $15,495 for 2027.',
      brackets: [
        { min: 0, max: 46_152, rate: 0.087 },
        { min: 46_152, max: 92_303, rate: 0.145 },
        { min: 92_303, max: 164_792, rate: 0.158 },
        { min: 164_792, max: 230_710, rate: 0.178 },
        { min: 230_710, max: 294_734, rate: 0.198 },
        { min: 294_734, max: 589_469, rate: 0.208 },
        { min: 589_469, max: 1_178_938, rate: 0.213 },
        { min: 1_178_938, max: Infinity, rate: 0.218 }
      ],
      bpa: flatBpa(15_495, 0.087),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.063,
      nonEligibleDivCredit: 0.032
    },
    NT: {
      code: 'NT',
      name: 'Northwest Territories',
      shortName: 'N.W.T.',
      year: 2027,
      indexationNote: 'Indexed at the 2.6% federal CPI factor (BPA rises to $18,672).',
      brackets: [
        { min: 0, max: 54_381, rate: 0.059 },
        { min: 54_381, max: 108_765, rate: 0.086 },
        { min: 108_765, max: 176_827, rate: 0.122 },
        { min: 176_827, max: Infinity, rate: 0.1405 }
      ],
      bpa: flatBpa(18_672, 0.059),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.115,
      nonEligibleDivCredit: 0.06
    },
    YT: {
      code: 'YT',
      name: 'Yukon',
      shortName: 'Yukon',
      year: 2027,
      indexationNote: 'Mirrors 2027 federal 2.6% indexation & BPA clawback ($16,879→$15,214); top tier over $500k.',
      brackets: [
        { min: 0, max: 60_044, rate: 0.064 },
        { min: 60_044, max: 120_088, rate: 0.09 },
        { min: 120_088, max: 186_157, rate: 0.109 },
        { min: 186_157, max: 500_000, rate: 0.128 },
        { min: 500_000, max: Infinity, rate: 0.15 }
      ],
      bpa: {
        max: 16_879,
        min: 15_214,
        phaseoutStart: 186_157,
        phaseoutEnd: 265_203,
        creditRate: 0.064
      },
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.1202,
      nonEligibleDivCredit: 0.0067
    },
    NU: {
      code: 'NU',
      name: 'Nunavut',
      shortName: 'Nunavut',
      year: 2027,
      indexationNote: 'Indexed at the 2.6% federal CPI factor (BPA rises to $20,170).',
      brackets: [
        { min: 0, max: 57_252, rate: 0.04 },
        { min: 57_252, max: 114_503, rate: 0.07 },
        { min: 114_503, max: 186_156, rate: 0.09 },
        { min: 186_156, max: Infinity, rate: 0.115 }
      ],
      bpa: flatBpa(20_170, 0.04),
      surtax: [],
      federalAbatementRate: 0,
      eligibleDivCredit: 0.0551,
      nonEligibleDivCredit: 0.0261
    }
  }
};

/** Default initial calculator inputs (Ontario, 2026, $75,000). */
export const TAX_DEFAULT_INPUTS = {
  province: 'ON' as ProvinceCode,
  year: 2026 as TaxYear,
  income: 75_000,
  rrspContribution: 0,
  includeOhp: false,
  includeEmploymentAmount: false,
  payMode: 'annual' as const
};

/** Best-effort Canadian province detection from browser IANA timezone (first-visit convenience only). */
export const taxDetectDefaultProvince = (): ProvinceCode => {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (/Vancouver|Dawson_Creek|Fort_Nelson|Creston/i.test(tz)) return 'BC';
    if (/Edmonton/i.test(tz)) return 'AB';
    if (/Regina|Swift_Current/i.test(tz)) return 'SK';
    if (/Winnipeg/i.test(tz)) return 'MB';
    if (/Toronto|Thunder_Bay|Nipigon|Rainy_River|Atikokan/i.test(tz)) return 'ON';
    if (/Montreal|Blanc-Sablon/i.test(tz)) return 'QC';
    if (/Moncton/i.test(tz)) return 'NB';
    if (/Halifax|Glace_Bay/i.test(tz)) return 'NS';
    if (/St_Johns|Goose_Bay/i.test(tz)) return 'NL';
    if (/Yellowknife|Inuvik/i.test(tz)) return 'NT';
    if (/Whitehorse|Dawson$/i.test(tz)) return 'YT';
    if (/Iqaluit|Cambridge_Bay|Resolute|Coral_Harbour|Rankin_Inlet|Pangnirtung/i.test(tz)) return 'NU';
  } catch {
    /* ignore */
  }
  return 'ON';
};
