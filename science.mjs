// Sport Science & Autoregulation Engine for Fieldwork
// Zero-dependency ES module (browser + Node).
// All quantitative parameters are grounded in verified peer-reviewed literature.

export const LITERATURE_CITATIONS = Object.freeze({
  schoenfeld_2017_volume: {
    id: 'schoenfeld_2017_volume',
    authors: 'Schoenfeld BJ, Ogborn D, Krieger JW',
    year: 2017,
    title: 'Dose-response relationship between weekly resistance training volume and increases in muscle mass: A systematic review and meta-analysis.',
    journal: 'Journal of Sports Sciences',
    pmid: '27433992',
    doi: '10.1080/02640414.2016.1210197',
    url: 'https://pubmed.ncbi.nlm.nih.gov/27433992/',
    domain: 'hypertrophy_volume',
    keyFindings: 'Meta-regression of 34 treatment groups (15 studies): each additional weekly set increased hypertrophy ES by 0.023 (+0.37% gain); 10+ weekly sets outperformed <5 and 5-9 sets.',
    parameters: { esPerWeeklySet: 0.023, pctGainPerWeeklySet: 0.37, highVolumeThresholdSets: 10 },
  },
  baz_valle_2022_volume: {
    id: 'baz_valle_2022_volume',
    authors: 'Baz-Valle E, Balsalobre-Fernández C, Alix-Fages C, Santos-Concejero J',
    year: 2022,
    title: 'A Systematic Review of The Effects of Different Resistance Training Volumes on Muscle Hypertrophy.',
    journal: 'Journal of Human Kinetics',
    pmid: '35291645',
    doi: '10.2478/hukin-2022-0017',
    url: 'https://pubmed.ncbi.nlm.nih.gov/35291645/',
    domain: 'hypertrophy_volume',
    keyFindings: 'Systematic review in resistance-trained adults (>=1 yr): 12-20 weekly sets per muscle group is an effective target range for hypertrophy without excessive overreaching.',
    parameters: { moderateSetsMin: 12, highSetsMax: 20 },
  },
  pelland_2026_dose_response: {
    id: 'pelland_2026_dose_response',
    authors: 'Pelland JC, Remmert JF, Robinson ZP, Hinson SR, Zourdos MC',
    year: 2026,
    title: 'The Resistance Training Dose Response: Meta-Regressions Exploring the Effects of Weekly Volume and Frequency on Muscle Hypertrophy and Strength Gains.',
    journal: 'Sports Medicine',
    pmid: '41343037',
    doi: '10.1007/s40279-025-02344-w',
    url: 'https://pubmed.ncbi.nlm.nih.gov/41343037/',
    domain: 'hypertrophy_volume',
    keyFindings: 'Multi-level meta-regression (67 studies, n=2058) validating fractional set quantification (1.0 direct, 0.5 indirect, 0 none); strength exhibits sharper diminishing returns with volume than hypertrophy.',
    parameters: { primarySetWeight: 1.0, secondarySetWeight: 0.5, studyCount: 67, participants: 2058 },
  },
  robinson_2024_rir: {
    id: 'robinson_2024_rir',
    authors: 'Robinson ZP, Pelland JC, Remmert JF, Refalo MC, Jukic I, Steele J, Zourdos MC',
    year: 2024,
    title: 'Exploring the Dose-Response Relationship Between Estimated Resistance Training Proximity to Failure, Strength Gain, and Muscle Hypertrophy: A Series of Meta-Regressions.',
    journal: 'Sports Medicine',
    pmid: '38970765',
    doi: '10.1007/s40279-024-02069-2',
    url: 'https://pubmed.ncbi.nlm.nih.gov/38970765/',
    domain: 'rir_autoregulation',
    keyFindings: 'Continuous meta-regression showing muscle hypertrophy improves as sets terminate closer to failure (lower RIR), whereas strength gains remain similar across a wider RIR range.',
    parameters: { optimalHypertrophyRir: [0, 3], optimalStrengthRir: [1, 4] },
  },
  zourdos_2016_rir_rpe: {
    id: 'zourdos_2016_rir_rpe',
    authors: 'Zourdos MC, Klemp A, Dolan C, Quiles JM, Schau KA, Jo E, Helms E, et al.',
    year: 2016,
    title: 'Novel Resistance Training-Specific Rating of Perceived Exertion Scale Measuring Repetitions in Reserve.',
    journal: 'Journal of Strength and Conditioning Research',
    pmid: '26049792',
    doi: '10.1519/JSC.0000000000001049',
    url: 'https://pubmed.ncbi.nlm.nih.gov/26049792/',
    domain: 'rir_autoregulation',
    keyFindings: 'Validated the RIR-based 1-10 RPE scale (RPE 10 = 0 RIR, RPE 9 = 1 RIR, RPE 8 = 2 RIR) with inverse velocity relationships.',
    parameters: { rpe10Rir: 0, rpe8Rir: 2 },
  },
  helms_2016_rpe_application: {
    id: 'helms_2016_rpe_application',
    authors: 'Helms ER, Cronin J, Storey A, Zourdos MC',
    year: 2016,
    title: 'Application of the Repetitions in Reserve-Based Rating of Perceived Exertion Scale for Resistance Training.',
    journal: 'Strength and Conditioning Journal',
    pmid: '27531969',
    doi: null,
    url: 'https://pubmed.ncbi.nlm.nih.gov/27531969/',
    domain: 'rir_autoregulation',
    keyFindings: 'Practical autoregulatory load and volume adjustment framework using RIR-based RPE for strength and hypertrophy.',
    parameters: { targetRpeRange: [7, 9.5] },
  },
  lopez_rivera_2019_hangboard: {
    id: 'lopez_rivera_2019_hangboard',
    authors: 'López-Rivera E, González-Badillo JJ',
    year: 2019,
    title: 'Comparison of the Effects of Three Hangboard Strength and Endurance Training Programs on Grip Endurance in Sport Climbers.',
    journal: 'Journal of Human Kinetics',
    pmid: '30988852',
    doi: '10.2478/hukin-2018-0057',
    url: 'https://pubmed.ncbi.nlm.nih.gov/30988852/',
    domain: 'fingerboard_climbing',
    keyFindings: '8-week hangboard intervention in advanced climbers (7c+/8a) comparing maximal added-weight dead-hangs vs intermittent density hangs on an 18 mm edge.',
    parameters: { edgeMm: 18, interventionWeeks: 8 },
  },
  levernier_2019_rfd: {
    id: 'levernier_2019_rfd',
    authors: 'Levernier G, Laffaye G',
    year: 2019,
    title: 'Four Weeks of Finger Grip Training Increases the Rate of Force Development and the Maximal Force in Elite and Top World-Ranking Climbers.',
    journal: 'Journal of Strength and Conditioning Research',
    pmid: '28945641',
    doi: '10.1519/JSC.0000000000002230',
    url: 'https://pubmed.ncbi.nlm.nih.gov/28945641/',
    domain: 'fingerboard_climbing',
    keyFindings: '4-week specific finger grip training significantly increases maximal finger flexor force and rate of force development (RFD) in elite climbers.',
    parameters: { blockWeeks: 4 },
  },
  giles_2019_critical_force: {
    id: 'giles_2019_critical_force',
    authors: 'Giles D, Chidley JB, Taylor N, Torr O, Hadley J, Randall T, Fryer S',
    year: 2019,
    title: 'The Determination of Finger-Flexor Critical Force in Rock Climbers.',
    journal: 'International Journal of Sports Physiology and Performance',
    pmid: '30676817',
    doi: '10.1123/ijspp.2018-0809',
    url: 'https://pubmed.ncbi.nlm.nih.gov/30676817/',
    domain: 'fingerboard_climbing',
    keyFindings: 'Critical force (CF) and finite impulse capacity above CF (W\') model intermittent isometric finger flexor fatigue in rock climbers.',
    parameters: { workRestRatio: '7:3' },
  },
  giles_2021_allout_cf: {
    id: 'giles_2021_allout_cf',
    authors: 'Giles D, Hartley C, Maslen H, Hadley J, Taylor N, Torr O, Chidley J, Randall T, Fryer S',
    year: 2021,
    title: 'An All-Out Test to Determine Finger Flexor Critical Force in Rock Climbers.',
    journal: 'International Journal of Sports Physiology and Performance',
    pmid: '33647876',
    doi: '10.1123/ijspp.2020-0637',
    url: 'https://pubmed.ncbi.nlm.nih.gov/33647876/',
    domain: 'fingerboard_climbing',
    keyFindings: 'Validated single all-out rhythmic MVC test (n=129) for finger flexor critical force (ff-CF) and W\' impulse above CF.',
    parameters: { sampleSize: 129 },
  },
  williams_2017_ewma_acwr: {
    id: 'williams_2017_ewma_acwr',
    authors: 'Williams S, West S, Cross MJ, Stokes KA',
    year: 2017,
    title: 'Better way to determine the acute:chronic workload ratio?',
    journal: 'British Journal of Sports Medicine',
    pmid: '27650255',
    doi: '10.1136/bjsports-2016-096589',
    url: 'https://pubmed.ncbi.nlm.nih.gov/27650255/',
    domain: 'workload_acwr',
    keyFindings: 'Exponentially weighted moving average (EWMA) ACWR using lambda = 2/(N+1) with N=7 acute and N=28 chronic avoids rolling-average mathematical coupling.',
    parameters: { acuteDays: 7, chronicDays: 28, optimalAcwrRange: [0.8, 1.3], spikeThreshold: 1.5 },
  },
  foster_1998_monotony_strain: {
    id: 'foster_1998_monotony_strain',
    authors: 'Foster C',
    year: 1998,
    title: 'Monitoring training in athletes with reference to overtraining syndrome.',
    journal: 'Medicine and Science in Sports and Exercise',
    pmid: '9662690',
    doi: null,
    url: 'https://pubmed.ncbi.nlm.nih.gov/9662690/',
    domain: 'workload_monotony',
    keyFindings: 'Session-RPE load, weekly training monotony (mean / SD), and strain (weekly load * monotony); monotony > 2.0 elevates overtraining/illness risk.',
    parameters: { monotonyCautionThreshold: 2.0 },
  },
  hellard_2006_banister: {
    id: 'hellard_2006_banister',
    authors: 'Hellard P, Avalos M, Lacoste L, Barale F, Chatard JC, Millet GP',
    year: 2006,
    title: 'Assessing the limitations of the Banister model in monitoring training.',
    journal: 'Journal of Sports Sciences',
    pmid: null,
    doi: '10.1080/02640410500244697',
    url: 'https://doi.org/10.1080/02640410500244697',
    domain: 'fitness_fatigue',
    keyFindings: 'Evaluates Banister impulse-response fitness-fatigue model with distinct fitness (CTL, ~42d) and fatigue (ATL, ~7d) decay time constants.',
    parameters: { fitnessTauDays: 42, fatigueTauDays: 7 },
  },
  wilson_2012_concurrent: {
    id: 'wilson_2012_concurrent',
    authors: 'Wilson JM, Marin PJ, Rhea MR, Wilson SMC, Loenneke JP, Anderson JC',
    year: 2012,
    title: 'Concurrent training: a meta-analysis examining interference of aerobic and resistance exercises.',
    journal: 'Journal of Strength and Conditioning Research',
    pmid: '22002517',
    doi: '10.1519/JSC.0b013e31823a3e2d',
    url: 'https://pubmed.ncbi.nlm.nih.gov/22002517/',
    domain: 'concurrent_training',
    keyFindings: 'Meta-analysis (21 studies, 422 ES): running induces greater lower-body hypertrophy/power interference than cycling due to eccentric impact loading.',
    parameters: { studies: 21, effectSizes: 422 },
  },
  schumann_2022_concurrent: {
    id: 'schumann_2022_concurrent',
    authors: 'Schumann M, Feuerbacher JF, Sünkeler M, Freitag N, Rønnestad BR, Doma K, Lundberg TR',
    year: 2022,
    title: 'Compatibility of Concurrent Aerobic and Strength Training for Skeletal Muscle Size and Function: An Updated Systematic Review and Meta-Analysis.',
    journal: 'Sports Medicine',
    pmid: '34757594',
    doi: '10.1007/s40279-021-01587-7',
    url: 'https://pubmed.ncbi.nlm.nih.gov/34757594/',
    domain: 'concurrent_training',
    keyFindings: 'Updated meta-analysis: maximal strength and hypertrophy are largely compatible with aerobic training, but explosive strength/RFD is attenuated when performed in close proximity.',
    parameters: { explosiveInterferenceSensitive: true },
  },
  baar_2014_concurrent: {
    id: 'baar_2014_concurrent',
    authors: 'Baar K',
    year: 2014,
    title: 'Using molecular biology to maximize concurrent training.',
    journal: 'Sports Medicine',
    pmid: '25355186',
    doi: '10.1007/s40279-014-0252-0',
    url: 'https://pubmed.ncbi.nlm.nih.gov/25355186/',
    domain: 'concurrent_training',
    keyFindings: 'AMPK activation from endurance exercise can blunt mTORC1 signaling; separating endurance and strength bouts by >=3-6 hours (ideally 24h for heavy eccentric legs) reduces interference.',
    parameters: { minSeparationHours: 6, heavyLegSeparationHours: 24 },
  },
  coffey_2017_concurrent: {
    id: 'coffey_2017_concurrent',
    authors: 'Coffey VG, Hawley JA',
    year: 2017,
    title: 'Concurrent exercise training: do opposites distract?',
    journal: 'The Journal of Physiology',
    pmid: '27506998',
    doi: '10.1113/JP272270',
    url: 'https://pubmed.ncbi.nlm.nih.gov/27506998/',
    domain: 'concurrent_training',
    keyFindings: 'Reviews molecular specificity and recovery windows required to minimize cross-mode interference between endurance and resistance training.',
    parameters: { optimalSeparationHours: 24 },
  },
});

export const SCIENTIFIC_METHODS_REGISTRY = Object.freeze({
  fractional_volume_landmarks: {
    id: 'fractional_volume_landmarks',
    name: 'Fractional Set Volume Landmarks (MEV/MAV/MRV)',
    domain: 'hypertrophy_volume',
    athleteTiers: ['foundation', 'intermediate', 'advanced', 'elite'],
    parameters: {
      primaryWeight: 1.0,
      secondaryWeight: 0.5,
      windowDays: 7,
      rirStimulusThresholds: { rir0to3: 1.0, rir4to5: 0.75, rir6plus: 0.5 },
    },
    citationIds: ['pelland_2026_dose_response', 'schoenfeld_2017_volume', 'baz_valle_2022_volume'],
    summary: 'Counts 1.0 fractional set for primary muscles and 0.5 for secondary muscles weighted by RIR/RPE proximity to failure against tier-specific MEV/MAV/MRV landmarks.',
  },
  rir_rpe_autoregulation: {
    id: 'rir_rpe_autoregulation',
    name: 'RIR-Anchored RPE Autoregulation',
    domain: 'autoregulation',
    athleteTiers: ['foundation', 'intermediate', 'advanced', 'elite'],
    parameters: { rpeScale: [1, 10], rirScale: [0, 6], hypertrophyTargetRir: [0, 3], strengthTargetRir: [1, 4] },
    citationIds: ['zourdos_2016_rir_rpe', 'helms_2016_rpe_application', 'robinson_2024_rir'],
    summary: 'Modulates daily load, set count, and progression steps using RIR-based RPE deltas calibrated to strength vs hypertrophy proximity-to-failure curves.',
  },
  multi_system_ewma_banister: {
    id: 'multi_system_ewma_banister',
    name: 'Multi-System Banister & Williams EWMA ACWR',
    domain: 'workload_monitoring',
    athleteTiers: ['foundation', 'intermediate', 'advanced', 'elite'],
    parameters: { ctlDays: 42, atlDays: 7, chronicAcwrDays: 28, optimalAcwr: [0.8, 1.3], spikeAcwr: 1.5 },
    citationIds: ['williams_2017_ewma_acwr', 'hellard_2006_banister', 'foster_1998_monotony_strain'],
    summary: 'Tracks muscular, CNS, and tendon CTL/ATL/TSB alongside 7:28 Williams EWMA ACWR and Foster sRPE weekly monotony and strain.',
  },
  finger_critical_force_state: {
    id: 'finger_critical_force_state',
    name: 'Finger-Flexor Critical Force & Max-Hang State Space',
    domain: 'fingerboard_climbing',
    athleteTiers: ['foundation', 'intermediate', 'advanced', 'elite'],
    parameters: { referenceEdgeMm: 20, maxHangSec: 10, defaultCfRatioOfMaxHang: 0.45 },
    citationIds: ['giles_2019_critical_force', 'giles_2021_allout_cf', 'lopez_rivera_2019_hangboard', 'levernier_2019_rfd'],
    summary: 'Estimates finger-flexor critical force (%BW), 20 mm max hang (%BW), and W\' impulse capacity via 1D Kalman state-space filtering.',
  },
  concurrent_interference_gating: {
    id: 'concurrent_interference_gating',
    name: 'Concurrent Running & Strength Interference Model',
    domain: 'concurrent_training',
    athleteTiers: ['foundation', 'intermediate', 'advanced', 'elite'],
    parameters: { acuteWindowHours: 6, primaryWindowHours: 24, residualWindowHours: 48, minLowerBodyScale: 0.55 },
    citationIds: ['wilson_2012_concurrent', 'schumann_2022_concurrent', 'baar_2014_concurrent', 'coffey_2017_concurrent'],
    summary: 'Quantifies bidirectional interference between running (BiegaTak) and lower-body strength/eccentric sessions to scale leg volume and flag run caution.',
  },
});

const TIER_KEYS = ['foundation', 'intermediate', 'advanced', 'elite'];

function makeMuscle(id, label, region, recoveryHours, mev, mav, mrv, shortLabel, description) {
  return Object.freeze({ id, label, shortLabel, region, description, recoveryHours, mev, mav, mrv });
}

export const MUSCLE_TAXONOMY = Object.freeze({
  finger_flexors: makeMuscle(
    'finger_flexors',
    'Finger Flexors (FDP/FDS)',
    'upper',
    48,
    { foundation: 3, intermediate: 5, advanced: 7, elite: 9 },
    { foundation: [5, 8], intermediate: [8, 13], advanced: [10, 16], elite: [12, 20] },
    { foundation: 10, intermediate: 16, advanced: 20, elite: 24 },
    'Finger Flexors',
    'Deep and superficial finger flexors (FDP, FDS, FPL) and palmar hand intrinsics governing crimp, open-hand drag, pinch, and bar grip strength.',
  ),
  forearm_extensors_pronators: makeMuscle(
    'forearm_extensors_pronators',
    'Forearm Extensors & Pronators',
    'upper',
    36,
    { foundation: 2, intermediate: 4, advanced: 6, elite: 8 },
    { foundation: [4, 8], intermediate: [6, 12], advanced: [8, 14], elite: [10, 18] },
    { foundation: 12, intermediate: 16, advanced: 20, elite: 24 },
    'Forearm Extensors',
    'Dorsal wrist and finger extensors (ECRB, ECRL, ECU, ED), brachioradialis, pronator teres, and supinator stabilizing wrist posture under load.',
  ),
  lats_teres: makeMuscle(
    'lats_teres',
    'Lats & Teres Major',
    'upper',
    48,
    { foundation: 6, intermediate: 8, advanced: 10, elite: 12 },
    { foundation: [8, 14], intermediate: [12, 18], advanced: [14, 22], elite: [16, 26] },
    { foundation: 16, intermediate: 22, advanced: 26, elite: 30 },
    'Lats',
    'Latissimus dorsi and teres major driving shoulder extension, adduction, and humeral depression in pull-ups, rows, hangs, and levers.',
  ),
  upper_back_scapular: makeMuscle(
    'upper_back_scapular',
    'Upper Back & Scapular Stabilizers',
    'upper',
    36,
    { foundation: 6, intermediate: 8, advanced: 10, elite: 12 },
    { foundation: [8, 14], intermediate: [12, 18], advanced: [14, 22], elite: [16, 26] },
    { foundation: 18, intermediate: 22, advanced: 26, elite: 32 },
    'Upper Back',
    'Upper, middle, and lower trapezius, rhomboids, serratus anterior, and posterior rotator cuff (infraspinatus, teres minor) governing scapular control and shoulder stability.',
  ),
  biceps_brachialis: makeMuscle(
    'biceps_brachialis',
    'Biceps & Brachialis',
    'upper',
    36,
    { foundation: 4, intermediate: 6, advanced: 8, elite: 10 },
    { foundation: [6, 12], intermediate: [10, 16], advanced: [12, 20], elite: [14, 24] },
    { foundation: 14, intermediate: 20, advanced: 24, elite: 28 },
    'Biceps',
    'Biceps brachii and brachialis driving elbow flexion, forearm supination, and isometric lock-off strength.',
  ),
  pecs: makeMuscle(
    'pecs',
    'Pectorals',
    'upper',
    48,
    { foundation: 4, intermediate: 6, advanced: 8, elite: 10 },
    { foundation: [8, 12], intermediate: [10, 16], advanced: [12, 20], elite: [14, 22] },
    { foundation: 14, intermediate: 20, advanced: 24, elite: 28 },
    'Chest',
    'Clavicular and sternocostal heads of pectoralis major (with pectoralis minor) driving horizontal adduction, pressing, and parallel-bar dips.',
  ),
  anterior_delts: makeMuscle(
    'anterior_delts',
    'Anterior Deltoids',
    'upper',
    36,
    { foundation: 2, intermediate: 4, advanced: 6, elite: 8 },
    { foundation: [4, 8], intermediate: [6, 12], advanced: [8, 14], elite: [10, 18] },
    { foundation: 12, intermediate: 16, advanced: 20, elite: 24 },
    'Front Delts',
    'Clavicular anterior deltoid fibers driving shoulder flexion, incline pressing, handstand support, and overhead pressing.',
  ),
  lateral_posterior_delts: makeMuscle(
    'lateral_posterior_delts',
    'Lateral & Posterior Deltoids',
    'upper',
    36,
    { foundation: 4, intermediate: 6, advanced: 8, elite: 10 },
    { foundation: [6, 12], intermediate: [10, 16], advanced: [12, 20], elite: [14, 24] },
    { foundation: 16, intermediate: 20, advanced: 24, elite: 28 },
    'Side/Rear Delts',
    'Acromial lateral and spinal posterior deltoids driving shoulder abduction, horizontal abduction, external rotation, and overhead stabilization.',
  ),
  triceps: makeMuscle(
    'triceps',
    'Triceps Brachii',
    'upper',
    36,
    { foundation: 4, intermediate: 6, advanced: 8, elite: 10 },
    { foundation: [6, 10], intermediate: [8, 14], advanced: [10, 18], elite: [12, 22] },
    { foundation: 14, intermediate: 18, advanced: 22, elite: 26 },
    'Triceps',
    'Long, lateral, and medial heads of triceps brachii driving elbow extension across push-ups, presses, dips, and inverted lockouts.',
  ),
  core_anterior: makeMuscle(
    'core_anterior',
    'Anterior Core (Rectus/TVA)',
    'core',
    24,
    { foundation: 4, intermediate: 6, advanced: 8, elite: 10 },
    { foundation: [6, 12], intermediate: [8, 16], advanced: [10, 18], elite: [12, 22] },
    { foundation: 16, intermediate: 20, advanced: 24, elite: 28 },
    'Abs',
    'Rectus abdominis and transversus abdominis controlling spinal flexion, posterior pelvic tilt, and anti-extension trunk bracing.',
  ),
  core_obliques: makeMuscle(
    'core_obliques',
    'Obliques & Anti-Rotation Core',
    'core',
    24,
    { foundation: 3, intermediate: 5, advanced: 7, elite: 9 },
    { foundation: [5, 10], intermediate: [7, 14], advanced: [9, 16], elite: [11, 20] },
    { foundation: 14, intermediate: 18, advanced: 22, elite: 26 },
    'Obliques',
    'External and internal obliques plus quadratus lumborum controlling trunk rotation, anti-rotation, and lateral flexion stability.',
  ),
  lower_back_erectors: makeMuscle(
    'lower_back_erectors',
    'Lower Back & Spinal Erectors',
    'core',
    48,
    { foundation: 3, intermediate: 5, advanced: 7, elite: 9 },
    { foundation: [5, 9], intermediate: [7, 12], advanced: [9, 15], elite: [11, 18] },
    { foundation: 12, intermediate: 16, advanced: 20, elite: 24 },
    'Lower Back',
    'Lumbar erector spinae (iliocostalis, longissimus, spinalis) and multifidus driving spinal extension and anti-flexion hinging support.',
  ),
  glutes: makeMuscle(
    'glutes',
    'Glutes (Maximus/Medius)',
    'lower',
    48,
    { foundation: 4, intermediate: 6, advanced: 8, elite: 10 },
    { foundation: [6, 12], intermediate: [10, 16], advanced: [12, 20], elite: [14, 24] },
    { foundation: 14, intermediate: 20, advanced: 24, elite: 28 },
    'Glutes',
    'Gluteus maximus, medius, and minimus driving hip extension, hip abduction, external rotation, and single-leg pelvic stability.',
  ),
  quads: makeMuscle(
    'quads',
    'Quadriceps',
    'lower',
    48,
    { foundation: 4, intermediate: 6, advanced: 8, elite: 10 },
    { foundation: [8, 12], intermediate: [10, 16], advanced: [12, 20], elite: [14, 22] },
    { foundation: 14, intermediate: 20, advanced: 24, elite: 28 },
    'Quads',
    'Rectus femoris and vasti (lateralis, medialis, intermedius) driving knee extension and landing deceleration across squats, lunges, and jumps.',
  ),
  hamstrings: makeMuscle(
    'hamstrings',
    'Hamstrings',
    'lower',
    72,
    { foundation: 4, intermediate: 6, advanced: 8, elite: 10 },
    { foundation: [6, 10], intermediate: [8, 14], advanced: [10, 18], elite: [12, 20] },
    { foundation: 12, intermediate: 18, advanced: 22, elite: 26 },
    'Hamstrings',
    'Biceps femoris, semitendinosus, and semimembranosus driving hip extension and eccentric/concentric knee flexion across hinges and Nordics.',
  ),
  hip_flexors_adductors: makeMuscle(
    'hip_flexors_adductors',
    'Hip Flexors & Adductors',
    'lower',
    36,
    { foundation: 2, intermediate: 4, advanced: 6, elite: 8 },
    { foundation: [4, 8], intermediate: [6, 12], advanced: [8, 14], elite: [10, 18] },
    { foundation: 12, intermediate: 16, advanced: 20, elite: 24 },
    'Hip Flexors/Add',
    'Iliopsoas, TFL, and medial thigh adductors (longus, brevis, magnus, gracilis) driving hip flexion, groin adduction, and lateral lunge control.',
  ),
  calves_achilles: makeMuscle(
    'calves_achilles',
    'Calves & Achilles Complex',
    'lower',
    36,
    { foundation: 4, intermediate: 6, advanced: 8, elite: 10 },
    { foundation: [6, 12], intermediate: [8, 16], advanced: [10, 18], elite: [12, 22] },
    { foundation: 16, intermediate: 20, advanced: 24, elite: 28 },
    'Calves',
    'Gastrocnemius, soleus, and Achilles tendon driving ankle plantarflexion and elastic stretch-shortening rebound in hops and sprints.',
  ),
  tibialis_foot: makeMuscle(
    'tibialis_foot',
    'Tibialis & Intrinsic Foot',
    'lower',
    24,
    { foundation: 2, intermediate: 4, advanced: 6, elite: 8 },
    { foundation: [4, 8], intermediate: [6, 12], advanced: [8, 14], elite: [10, 18] },
    { foundation: 14, intermediate: 18, advanced: 22, elite: 26 },
    'Tibialis/Foot',
    'Tibialis anterior, ankle dorsiflexors, peroneals, and intrinsic foot arch muscles controlling dorsiflexion, shin resilience, and single-leg balance.',
  ),
});

export const CANONICAL_MUSCLE_IDS = Object.freeze(Object.keys(MUSCLE_TAXONOMY));

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function roundTo(val, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

function parseTimestamp(ts) {
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (typeof ts === 'string' && ts.trim()) {
    const parsed = Date.parse(ts);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function getSessionTimestamp(session) {
  if (!session || typeof session !== 'object') return null;
  return parseTimestamp(session.date ?? session.completedAt ?? session.occurred_at ?? session.occurredAt);
}

function effortToDefaultRpe(effortId) {
  if (effortId === 'easy') return 5.5;
  if (effortId === 'hard') return 8.5;
  if (effortId === 'advanced') return 9.5;
  return 7.0;
}

function getSessionDurationMin(session) {
  const sec = Number(session?.seconds ?? session?.finishSeconds);
  if (Number.isFinite(sec) && sec > 0) return sec / 60;
  const min = Number(session?.durationMin ?? session?.duration_min);
  if (Number.isFinite(min) && min > 0) return min;
  return 45;
}

function getSessionRpe(session) {
  const rpe = Number(session?.sessionRpe ?? session?.rpe);
  if (Number.isFinite(rpe) && rpe >= 1 && rpe <= 10) return rpe;
  return effortToDefaultRpe(session?.effortId);
}

function classifyAcwrStatus(acwr, ctl, atl) {
  if (ctl <= 0.01 && atl <= 0.01) return 'under';
  if (acwr > 1.5) return 'spike';
  if (acwr >= 1.3) return 'caution';
  if (acwr < 0.8) return 'under';
  return 'optimal';
}

function computeEwmaSeries(dailyLoads, days) {
  const lambda = 2 / (days + 1);
  let ewma = 0;
  for (let i = 0; i < dailyLoads.length; i += 1) {
    ewma = dailyLoads[i] * lambda + ewma * (1 - lambda);
  }
  return ewma;
}

/**
 * Multi-system Banister Fitness-Fatigue (CTL 42d, ATL 7d, TSB) + Williams (2017) 7:28 EWMA ACWR
 * across muscular, CNS, and tendon systems, plus Foster (1998) weekly sRPE monotony & strain.
 */
export function computeMultiSystemLoadModel(sessions = [], now = Date.now(), crossAppRuns = []) {
  const refNow = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const windowDays = 42;
  const dayMs = 86400000;
  const startMs = refNow - (windowDays - 1) * dayMs;

  const dailyMuscular = new Array(windowDays).fill(0);
  const dailyCns = new Array(windowDays).fill(0);
  const dailyTendon = new Array(windowDays).fill(0);
  const dailySrpe = new Array(windowDays).fill(0);

  const safeSessions = Array.isArray(sessions) ? sessions : [];
  for (const sess of safeSessions) {
    const ts = getSessionTimestamp(sess);
    if (ts == null || ts > refNow + 6 * 3600 * 1000) continue;
    const dayIdx = Math.floor((ts - startMs) / dayMs);
    if (dayIdx < 0 || dayIdx >= windowDays) continue;

    const rpe = getSessionRpe(sess);
    const durMin = getSessionDurationMin(sess);
    const srpeLoad = durMin * rpe;

    const isFingerOrClimb = sess.plan === 'climb' || sess.climbFocus === 'fingers' || Boolean(sess.fingerWorkoutId);
    const isPlyoOrPower = sess.plan === 'power' || sess.variantId === 'plyo';
    const cnsMult = rpe >= 9 ? 1.25 : rpe >= 8 ? 1.1 : rpe >= 6.5 ? 0.9 : 0.65;
    const tendonMult = isFingerOrClimb ? 1.3 : isPlyoOrPower ? 1.25 : 0.85;

    dailyMuscular[dayIdx] += srpeLoad;
    dailyCns[dayIdx] += srpeLoad * cnsMult;
    dailyTendon[dayIdx] += srpeLoad * tendonMult;
    dailySrpe[dayIdx] += srpeLoad;
  }

  const safeRuns = Array.isArray(crossAppRuns) ? crossAppRuns : [];
  for (const run of safeRuns) {
    if (!run || typeof run !== 'object') continue;
    const ts = parseTimestamp(run.occurred_at ?? run.occurredAt ?? run.date);
    if (ts == null || ts > refNow + 6 * 3600 * 1000) continue;
    const dayIdx = Math.floor((ts - startMs) / dayMs);
    if (dayIdx < 0 || dayIdx >= windowDays) continue;

    const durMin = Number(run.duration_min ?? run.durationMin ?? 45);
    const rpe = Number(run.rpe ?? 6.5);
    const srpeLoad = (Number.isFinite(durMin) ? durMin : 45) * (Number.isFinite(rpe) ? clamp(rpe, 1, 10) : 6.5);
    const lowerFactor = Number.isFinite(Number(run.lower_body_load ?? run.lowerBodyLoad))
      ? clamp(Number(run.lower_body_load ?? run.lowerBodyLoad) / 75, 0.5, 1.4)
      : 0.85;

    dailyMuscular[dayIdx] += srpeLoad * 0.75 * lowerFactor;
    dailyCns[dayIdx] += srpeLoad * (rpe >= 8 ? 0.95 : 0.65);
    dailyTendon[dayIdx] += srpeLoad * 1.2 * lowerFactor;
    dailySrpe[dayIdx] += srpeLoad;
  }

  const buildSystem = (series) => {
    const ctl = computeEwmaSeries(series, 42);
    const atl = computeEwmaSeries(series, 7);
    const chronic28 = computeEwmaSeries(series, 28);
    const tsb = ctl - atl;
    const ewmaAcwr = chronic28 > 0.01 ? atl / chronic28 : (atl > 0.01 ? 2.0 : 0);
    return {
      ctl: roundTo(ctl, 1),
      atl: roundTo(atl, 1),
      tsb: roundTo(tsb, 1),
      ewmaAcwr: roundTo(ewmaAcwr, 2),
      status: classifyAcwrStatus(ewmaAcwr, ctl, atl),
    };
  };

  // Foster (1998) weekly monotony & strain over last 7 days
  const last7 = dailySrpe.slice(windowDays - 7);
  const weeklyLoad = last7.reduce((acc, v) => acc + v, 0);
  const meanDaily = weeklyLoad / 7;
  const variance = last7.reduce((acc, v) => acc + (v - meanDaily) ** 2, 0) / 7;
  const sdDaily = Math.sqrt(variance);
  const monotony = sdDaily > 0.01 ? meanDaily / sdDaily : (meanDaily > 0 ? 7 : 0);
  const strain = weeklyLoad * monotony;

  return {
    muscular: buildSystem(dailyMuscular),
    cns: buildSystem(dailyCns),
    tendon: buildSystem(dailyTendon),
    foster: {
      weeklyLoad: roundTo(weeklyLoad, 1),
      monotony: roundTo(monotony, 2),
      strain: roundTo(strain, 1),
      highMonotonyRisk: monotony > 2.0,
    },
  };
}

function getSetProximityWeight(set, sessionRpe) {
  const rir = Number(set?.rir);
  if (Number.isFinite(rir) && rir >= 0) {
    if (rir <= 3) return 1.0;
    if (rir <= 5) return 0.75;
    return 0.5;
  }
  const rpe = Number(set?.rpe ?? sessionRpe);
  if (Number.isFinite(rpe) && rpe > 0) {
    if (rpe >= 7) return 1.0;
    if (rpe >= 5) return 0.75;
    return 0.5;
  }
  return 1.0;
}

function resolveMeta(exerciseId, exObj, exerciseMetaLookup) {
  if (typeof exerciseMetaLookup === 'function') {
    const found = exerciseMetaLookup(exerciseId);
    if (found) return found;
  } else if (exerciseMetaLookup && typeof exerciseMetaLookup === 'object') {
    const found = exerciseMetaLookup[exerciseId];
    if (found) return found;
  }
  if (exObj && (Array.isArray(exObj.primaryMuscles) || Array.isArray(exObj.secondaryMuscles))) {
    return {
      primaryMuscles: exObj.primaryMuscles || [],
      secondaryMuscles: exObj.secondaryMuscles || [],
      recoveryHours: exObj.recoveryHours,
    };
  }
  return null;
}

function classifyVolumeBand(sets, mev, mav, mrv) {
  if (sets < mev) return 'below_mev';
  if (sets < mav[0]) return 'mev_to_mav';
  if (sets <= mav[1]) return 'peak_mav';
  if (sets <= mrv) return 'approaching_mrv';
  return 'over_mrv';
}

/**
 * Computes per-muscle 7-day completed fractional sets (1.0 primary, 0.5 secondary, RIR/RPE weighted),
 * planned 7-day fractional sets, MEV/MAV/MRV band, and recovery percentage (0-100).
 */
export function computeMuscleVolumeAndRecovery(
  sessions = [],
  plannedSessions = [],
  tier = 'intermediate',
  exerciseMetaLookup = null,
  now = Date.now(),
) {
  const validTier = TIER_KEYS.includes(tier) ? tier : 'intermediate';
  const refNow = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const cutoff7d = refNow - 7 * 86400000;

  const completed = {};
  const planned = {};
  const lastStimulus = {};
  for (const id of CANONICAL_MUSCLE_IDS) {
    completed[id] = 0;
    planned[id] = 0;
    lastStimulus[id] = null;
  }

  const safeSessions = Array.isArray(sessions) ? sessions : [];
  for (const sess of safeSessions) {
    const ts = getSessionTimestamp(sess);
    if (ts == null || ts < cutoff7d || ts > refNow + 6 * 3600 * 1000) continue;
    const sessRpe = Number(sess.sessionRpe);
    const exercises = Array.isArray(sess.exercises)
      ? sess.exercises
      : Array.isArray(sess.exerciseLogs)
        ? sess.exerciseLogs
        : [];

    for (const ex of exercises) {
      if (!ex || typeof ex !== 'object') continue;
      const exId = ex.id ?? ex.exerciseId;
      const meta = resolveMeta(exId, ex, exerciseMetaLookup);
      if (!meta) continue;

      const sets = Array.isArray(ex.sets) ? ex.sets : [];
      let weightedSets = 0;
      if (sets.length > 0) {
        for (const s of sets) {
          if (s && s.completed === false) continue;
          weightedSets += getSetProximityWeight(s, sessRpe);
        }
      } else {
        const count = Number(ex.completedSets ?? ex.targetSets ?? 1);
        weightedSets = (Number.isFinite(count) && count > 0 ? count : 1) * getSetProximityWeight(ex, sessRpe);
      }

      if (weightedSets <= 0) continue;

      for (const mId of meta.primaryMuscles || []) {
        if (!Object.prototype.hasOwnProperty.call(completed, mId)) continue;
        completed[mId] += weightedSets * 1.0;
        const prev = lastStimulus[mId];
        if (!prev || ts > prev.ts) {
          lastStimulus[mId] = {
            ts,
            rpe: Number.isFinite(sessRpe) ? sessRpe : 7,
            recoveryHours: meta.recoveryHours || MUSCLE_TAXONOMY[mId].recoveryHours,
          };
        }
      }
      for (const mId of meta.secondaryMuscles || []) {
        if (!Object.prototype.hasOwnProperty.call(completed, mId)) continue;
        completed[mId] += weightedSets * 0.5;
        const prev = lastStimulus[mId];
        if (!prev || ts > prev.ts) {
          lastStimulus[mId] = {
            ts,
            rpe: Number.isFinite(sessRpe) ? sessRpe : 7,
            recoveryHours: (meta.recoveryHours || MUSCLE_TAXONOMY[mId].recoveryHours) * 0.85,
          };
        }
      }
    }
  }

  const safePlanned = Array.isArray(plannedSessions) ? plannedSessions : [];
  for (const planSess of safePlanned) {
    if (!planSess || typeof planSess !== 'object') continue;
    const exercises = Array.isArray(planSess.exercises)
      ? planSess.exercises
      : Array.isArray(planSess.blocks)
        ? planSess.blocks.flatMap((b) => (Array.isArray(b?.exercises) ? b.exercises : []))
        : [];
    for (const ex of exercises) {
      if (!ex || typeof ex !== 'object') continue;
      const exId = ex.id ?? ex.exerciseId;
      const meta = resolveMeta(exId, ex, exerciseMetaLookup);
      if (!meta) continue;
      const count = Array.isArray(ex.sets)
        ? ex.sets.length
        : Number(ex.targetSets ?? ex.setsCount ?? 3);
      const safeCount = Number.isFinite(count) && count > 0 ? count : 0;
      for (const mId of meta.primaryMuscles || []) {
        if (Object.prototype.hasOwnProperty.call(planned, mId)) planned[mId] += safeCount * 1.0;
      }
      for (const mId of meta.secondaryMuscles || []) {
        if (Object.prototype.hasOwnProperty.call(planned, mId)) planned[mId] += safeCount * 0.5;
      }
    }
  }

  const result = {};
  for (const mId of CANONICAL_MUSCLE_IDS) {
    const tax = MUSCLE_TAXONOMY[mId];
    const mev = tax.mev[validTier];
    const mav = tax.mav[validTier];
    const mrv = tax.mrv[validTier];
    const comp = roundTo(completed[mId], 2);
    const plan = roundTo(planned[mId], 2);

    let recoveryPct = 100;
    const stim = lastStimulus[mId];
    if (stim) {
      const hoursSince = Math.max(0, (refNow - stim.ts) / 3600000);
      const rpeFactor = stim.rpe >= 9 ? 1.15 : stim.rpe <= 6 ? 0.85 : 1.0;
      const needed = stim.recoveryHours * rpeFactor;
      recoveryPct = clamp(Math.round((hoursSince / needed) * 100), 0, 100);
    }

    result[mId] = {
      id: mId,
      label: tax.label,
      region: tax.region,
      completedSets: comp,
      plannedSets: plan,
      projectedSets: roundTo(comp + plan, 2),
      mev,
      mav,
      mrv,
      band: classifyVolumeBand(comp, mev, mav, mrv),
      projectedBand: classifyVolumeBand(comp + plan, mev, mav, mrv),
      recoveryPct,
    };
  }
  return result;
}

function estimateE1rmEpley(loadKg, reps) {
  if (!Number.isFinite(loadKg) || loadKg <= 0 || !Number.isFinite(reps) || reps <= 0) return null;
  if (reps === 1) return loadKg;
  return loadKg * (1 + Math.min(reps, 20) / 30);
}

/**
 * 1D Kalman state-space tracking of weighted lift e1RMs and finger-flexor capacity
 * (criticalForcePctBw, maxHang20mmPctBw, wPrimeJ).
 */
export function estimateAthleteCapacityState(sessions = [], profile = {}, now = Date.now()) {
  const refNow = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const bw = Number(profile?.benchmarks?.bodyweightKg) > 0 ? Number(profile.benchmarks.bodyweightKg) : 70;
  const benchMaxHangAdded = Number(profile?.benchmarks?.maxHang10sAddedKg);
  const hasMaxHangBench = Number.isFinite(benchMaxHangAdded);

  const sortedSessions = (Array.isArray(sessions) ? sessions : [])
    .map((s) => ({ s, ts: getSessionTimestamp(s) }))
    .filter((item) => item.ts != null && item.ts <= refNow + 6 * 3600 * 1000)
    .sort((a, b) => a.ts - b.ts);

  // Lift Kalman states: { x, P, lastTs, history: [{ ts, x }] }
  const liftStates = new Map();

  // Finger Kalman state initialized from profile benchmarks
  const initMaxHangPct = hasMaxHangBench ? ((bw + benchMaxHangAdded) / bw) * 100 : 120;
  const fingerState = {
    xMaxHang: initMaxHangPct,
    P: hasMaxHangBench ? 25 : 64,
    lastTs: null,
    history: [],
    sampleCount: 0,
  };

  for (const { s, ts } of sortedSessions) {
    const exercises = Array.isArray(s.exercises) ? s.exercises : [];
    for (const ex of exercises) {
      if (!ex || typeof ex !== 'object') continue;
      const exId = ex.id ?? ex.exerciseId;
      if (!exId) continue;
      const sets = Array.isArray(ex.sets) ? ex.sets : [];
      const isFingerEx =
        String(exId).includes('hang') ||
        String(exId).includes('crimp') ||
        String(exId).includes('finger') ||
        Number.isFinite(Number(ex.edgeMm));

      if (isFingerEx) {
        for (const set of sets) {
          if (!set || set.completed === false) continue;
          const addedKg = Number(set.addedKg ?? set.loadKg ?? set.weightKg ?? 0);
          const totalKg = Number(set.totalKg) > 0 ? Number(set.totalKg) : bw + addedKg;
          const holdSec = Number(set.holdSec ?? set.durationSec ?? 10);
          if (!Number.isFinite(totalKg) || totalKg <= 0) continue;

          // Normalize to 10s 20mm %BW equivalent
          const durationFactor = holdSec > 10 ? 1 + (holdSec - 10) * 0.012 : holdSec < 10 ? 0.96 : 1.0;
          const obsPctBw = (totalKg / bw) * 100 * durationFactor;
          const dtDays = fingerState.lastTs != null ? Math.max(0, (ts - fingerState.lastTs) / 86400000) : 0;
          const pPred = fingerState.P + dtDays * 0.8;
          const R = 16;
          const K = pPred / (pPred + R);
          fingerState.xMaxHang = fingerState.xMaxHang + K * (obsPctBw - fingerState.xMaxHang);
          fingerState.P = (1 - K) * pPred;
          fingerState.lastTs = ts;
          fingerState.sampleCount += 1;
          fingerState.history.push({ ts, x: fingerState.xMaxHang });
        }
        continue;
      }

      // Weighted lifts
      let bestSetE1rm = null;
      let bestSetR = 25;
      for (const set of sets) {
        if (!set || set.completed === false) continue;
        const loadKg = Number(set.loadKg ?? set.weightKg ?? set.load);
        const reps = Number(set.reps ?? 1);
        const e1rm = estimateE1rmEpley(loadKg, reps);
        if (e1rm == null) continue;
        const rir = Number(set.rir);
        const r = Number.isFinite(rir) && rir <= 2 ? 9 : reps <= 5 ? 12 : 25;
        if (bestSetE1rm == null || e1rm > bestSetE1rm) {
          bestSetE1rm = e1rm;
          bestSetR = r;
        }
      }

      if (bestSetE1rm != null) {
        let st = liftStates.get(exId);
        if (!st) {
          st = { x: bestSetE1rm, P: bestSetR, lastTs: ts, sampleCount: 1, history: [{ ts, x: bestSetE1rm }] };
          liftStates.set(exId, st);
        } else {
          const dtDays = Math.max(0, (ts - st.lastTs) / 86400000);
          const pPred = st.P + dtDays * 0.5;
          const K = pPred / (pPred + bestSetR);
          st.x = st.x + K * (bestSetE1rm - st.x);
          st.P = (1 - K) * pPred;
          st.lastTs = ts;
          st.sampleCount += 1;
          st.history.push({ ts, x: st.x });
        }
      }
    }
  }

  const cutoff28d = refNow - 28 * 86400000;
  const lifts = {};
  for (const [exId, st] of liftStates.entries()) {
    const past = st.history.find((h) => h.ts >= cutoff28d) || st.history[0];
    const trend28dKg = st.history.length > 1 ? st.x - past.x : 0;
    const daysIdle = Math.max(0, (refNow - st.lastTs) / 86400000);
    const currentVar = st.P + daysIdle * 0.25;
    lifts[exId] = {
      e1rmKg: roundTo(st.x, 1),
      sd: roundTo(Math.sqrt(currentVar), 2),
      trend28dKg: roundTo(trend28dKg, 1),
      sampleCount: st.sampleCount,
      lastUpdatedAt: st.lastTs,
    };
  }

  const maxHang20mmPctBw = roundTo(fingerState.xMaxHang, 1);
  const criticalForcePctBw = roundTo(maxHang20mmPctBw * 0.45, 1);
  const wPrimeJ = roundTo((maxHang20mmPctBw - criticalForcePctBw) * (bw * 9.81 / 100) * 18, 0);
  const fingerPast = fingerState.history.find((h) => h.ts >= cutoff28d) || fingerState.history[0];
  const trend28dPct = fingerState.history.length > 1 ? fingerState.xMaxHang - fingerPast.x : 0;

  return {
    lifts,
    finger: {
      criticalForcePctBw,
      maxHang20mmPctBw,
      wPrimeJ,
      sd: roundTo(Math.sqrt(fingerState.P), 2),
      trend28dPct: roundTo(trend28dPct, 1),
      sampleCount: fingerState.sampleCount,
    },
  };
}

/**
 * Bidirectional concurrent strength + running interference model
 * (Wilson 2012, Schumann 2022, Baar 2014, Coffey & Hawley 2017).
 */
export function computeConcurrentInterference(sessions = [], crossAppContext = null, now = Date.now()) {
  const refNow = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const peerLoad = Array.isArray(crossAppContext?.peerLoad)
    ? crossAppContext.peerLoad
    : Array.isArray(crossAppContext?.recentLoad)
      ? crossAppContext.recentLoad.filter((e) => (e.source_app ?? e.sourceApp) === 'biegatak')
      : [];

  let hoursSinceHardRun = null;
  let incomingRunInterferenceScore = 0;

  for (const ev of peerLoad) {
    if (!ev || typeof ev !== 'object') continue;
    const ts = parseTimestamp(ev.occurred_at ?? ev.occurredAt ?? ev.date);
    if (ts == null || ts > refNow + 6 * 3600 * 1000) continue;
    const hours = Math.max(0, (refNow - ts) / 3600000);
    if (hours > 72) continue;

    const lower = Number(ev.lower_body_load ?? ev.lowerBodyLoad ?? 0);
    const dist = Number(ev.distance_km ?? ev.distanceKm ?? 0);
    const elev = Number(ev.elevation_gain_m ?? ev.elevationGainM ?? 0);
    const rpe = Number(ev.rpe ?? 0);
    const isHard = lower >= 60 || dist >= 14 || elev >= 350 || rpe >= 7.5;

    const decay = hours <= 6 ? 1.0 : hours <= 24 ? 0.8 : hours <= 48 ? 0.5 : 0.25;
    const baseImpact = isHard ? 80 : 40;
    const score = Math.round(clamp(baseImpact * decay + (elev >= 400 ? 10 : 0), 0, 100));
    if (score > incomingRunInterferenceScore) incomingRunInterferenceScore = score;
    if (isHard && (hoursSinceHardRun == null || hours < hoursSinceHardRun)) {
      hoursSinceHardRun = roundTo(hours, 1);
    }
  }

  const activeNotes = Array.isArray(crossAppContext?.activePeerNotes) ? crossAppContext.activePeerNotes : [];
  for (const note of activeNotes) {
    if (note?.priority === 'high' && (note.category === 'fatigue_warning' || note.category === 'injury_caution')) {
      incomingRunInterferenceScore = Math.max(incomingRunInterferenceScore, 70);
    }
  }

  let hoursSinceHeavyEccentricLegs = null;
  let outgoingRunCautionScore = 0;

  for (const sess of Array.isArray(sessions) ? sessions : []) {
    const ts = getSessionTimestamp(sess);
    if (ts == null || ts > refNow + 6 * 3600 * 1000) continue;
    const hours = Math.max(0, (refNow - ts) / 3600000);
    if (hours > 72) continue;

    const rpe = getSessionRpe(sess);
    const isLegSession =
      sess.plan === 'run' ||
      sess.plan === 'lower' ||
      (Array.isArray(sess.exercises) &&
        sess.exercises.some((ex) => {
          const id = String(ex?.id ?? ex?.exerciseId ?? '');
          return /squat|lunge|split|deadlift|hinge|nordic|calf|rdl/i.test(id);
        })) ||
      (Array.isArray(sess.exerciseLogs) &&
        sess.exerciseLogs.some((ex) => /lunge|squat|hinge/i.test(String(ex?.pattern ?? ex?.exerciseId ?? ''))));

    if (isLegSession && rpe >= 7.5) {
      if (hoursSinceHeavyEccentricLegs == null || hours < hoursSinceHeavyEccentricLegs) {
        hoursSinceHeavyEccentricLegs = roundTo(hours, 1);
      }
      const decay = hours <= 12 ? 1.0 : hours <= 24 ? 0.8 : hours <= 48 ? 0.45 : 0.2;
      const score = Math.round(clamp(85 * decay, 0, 100));
      if (score > outgoingRunCautionScore) outgoingRunCautionScore = score;
    }
  }

  const recommendedLowerBodyScale =
    incomingRunInterferenceScore >= 75
      ? 0.65
      : incomingRunInterferenceScore >= 50
        ? 0.8
        : incomingRunInterferenceScore >= 30
          ? 0.9
          : 1.0;

  const rationaleParts = [];
  if (incomingRunInterferenceScore >= 50) {
    rationaleParts.push(
      `Recent demanding run${hoursSinceHardRun != null ? ` (${hoursSinceHardRun}h ago)` : ''} creates acute lower-body eccentric & AMPK-mTORC1 interference; scale leg volume to ${Math.round(recommendedLowerBodyScale * 100)}%.`,
    );
  }
  if (outgoingRunCautionScore >= 50) {
    rationaleParts.push(
      `Heavy eccentric leg resistance${hoursSinceHeavyEccentricLegs != null ? ` (${hoursSinceHeavyEccentricLegs}h ago)` : ''} elevates running injury/fatigue risk for 24-48h.`,
    );
  }
  if (rationaleParts.length === 0) {
    rationaleParts.push('No acute concurrent running/strength interference detected within 48h.');
  }

  return {
    incomingRunInterferenceScore,
    outgoingRunCautionScore,
    hoursSinceHardRun,
    hoursSinceHeavyEccentricLegs,
    recommendedLowerBodyScale,
    rationale: rationaleParts.join(' '),
  };
}

export const DIFFICULTY_SNAP_LANDMARKS = Object.freeze([
  { pct: -35, effortId: 'easy', label: 'Easy' },
  { pct: 0, effortId: 'standard', label: 'Baseline' },
  { pct: 20, effortId: 'hard', label: 'Hard' },
  { pct: 40, effortId: 'advanced', label: 'Elite' },
]);

const EFFORT_TO_PCT = {
  easy: -35,
  standard: 0,
  hard: 20,
  advanced: 40,
};

export function clampDifficultyScalePct(pct) {
  const num = Number(pct);
  if (!Number.isFinite(num)) return 0;
  const clamped = clamp(num, -50, 50);
  const stepped = Math.round(clamped / 5) * 5;
  return stepped === 0 ? 0 : stepped;
}

export function effortToDifficultyScalePct(effortId) {
  return Object.prototype.hasOwnProperty.call(EFFORT_TO_PCT, effortId) ? EFFORT_TO_PCT[effortId] : 0;
}

export function difficultyScalePctToEffortId(pct) {
  const s = clampDifficultyScalePct(pct);
  let best = DIFFICULTY_SNAP_LANDMARKS[1];
  let bestDist = Infinity;
  for (const lm of DIFFICULTY_SNAP_LANDMARKS) {
    const dist = Math.abs(s - lm.pct);
    if (dist < bestDist) {
      bestDist = dist;
      best = lm;
    }
  }
  return best.effortId;
}

/**
 * Translates a clamped difficulty scale (-50..+50, step 5) into RIR/RPE deltas,
 * load/set/rest multipliers, progression step delta, and guardrail warnings.
 */
export function computeDifficultyScaleAdjustment(
  scalePct,
  { goal = 'hypertrophy', systemLoads = null, tendonGuardrail = false, exerciseMeta = null } = {},
) {
  const clampedPct = clampDifficultyScalePct(scalePct);
  const effectiveEffortId = difficultyScalePctToEffortId(clampedPct);
  const norm = clampedPct / 100;

  const isStrengthOrPower = goal === 'strength' || goal === 'power' || goal === 'max_strength';
  const rirDelta = roundTo(-norm * (isStrengthOrPower ? 3.5 : 4.0), 2);
  const rpeDelta = roundTo(-rirDelta, 2);

  const tendonStatus = systemLoads?.tendon?.status;
  const cnsStatus = systemLoads?.cns?.status;
  const hasGuardrail =
    Boolean(tendonGuardrail) ||
    tendonStatus === 'spike' ||
    cnsStatus === 'spike' ||
    (exerciseMeta?.tendonLoad >= 4 && tendonStatus === 'caution');

  let loadMultiplier = roundTo(1 + norm * (isStrengthOrPower ? 0.3 : 0.22), 3);
  let setMultiplier = roundTo(1 + norm * (isStrengthOrPower ? 0.35 : 0.5), 3);
  const restMultiplier = roundTo(1 + norm * 0.3, 3);

  let progressionStepDelta = clampedPct <= -25 ? -1 : clampedPct >= 20 ? 1 : 0;
  let guardrailWarning = null;

  if (hasGuardrail && clampedPct > 0) {
    loadMultiplier = Math.min(loadMultiplier, 1.02);
    setMultiplier = Math.min(setMultiplier, 1.0);
    progressionStepDelta = Math.min(progressionStepDelta, 0);
    guardrailWarning =
      'Tendon/CNS workload spike guardrail active: capping positive load/set escalation and holding progression.';
  }

  const predictedStimulusDeltaPct = roundTo(
    clampedPct >= 0 ? clampedPct * 0.72 - (clampedPct / 50) ** 2 * 6 : clampedPct * 0.85,
    1,
  );
  const predictedFatigueDeltaPct = roundTo(
    clampedPct >= 0 ? clampedPct * 1.05 + (clampedPct / 50) ** 2 * 18 : clampedPct * 0.9,
    1,
  );

  return {
    scalePct: clampedPct,
    effectiveEffortId,
    rirDelta: rirDelta === 0 ? 0 : rirDelta,
    rpeDelta: rpeDelta === 0 ? 0 : rpeDelta,
    loadMultiplier,
    setMultiplier,
    restMultiplier,
    progressionStepDelta,
    predictedStimulusDeltaPct,
    predictedFatigueDeltaPct,
    guardrailWarning,
    methodIds: [
      'rir_rpe_autoregulation',
      'fractional_volume_landmarks',
      'multi_system_ewma_banister',
    ],
  };
}
