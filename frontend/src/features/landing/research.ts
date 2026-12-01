// Public projection only. See creative_direction.md for source fields and verification.
export const research = {
  dataset: 'Infineon AlCu v2',
  datasetUrl: 'https://zenodo.org/records/23442538',
  title: 'Development and Evaluation of a Virtual Metrology System for Semiconductor Process Quality Monitoring',
  observations: 5208,
  development: 4165,
  reserved: 1042,
  purgedAtValidationBoundary: 1,
  apcInputs: 110,
  targets: [
    { name: 'Mean thickness', mape: 0.7861786268677532, improvement: 39.11730291450348, baseline: 'Equipment Mean' },
    { name: 'Mean resistance', mape: 0.8362032646051081, improvement: 39.58395865817788, baseline: 'Global Mean' },
  ],
  example: {
    sourceWafer: 'V612558718',
    modelVersion: '1.0.0',
    predictedThickness: 150.79783630371094,
    measuredThickness: 150.17160998495598,
    predictedResistance: 0.0029088386800140142,
    measuredResistance: 0.0029236149535607,
  },
} as const
