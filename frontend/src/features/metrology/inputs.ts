import type { ModelSchema } from './contracts'

export type Editor = Record<string, string>
export type SensorInputs = Record<string, number | string | null>

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i
export function parseSensor(text: string) {
  const value = text.trim()
  if (!value) return null
  const number = Number(value)
  if (!decimal.test(value) || !Number.isFinite(number)) return undefined
  return number
}

export function prepareInputs(schema: ModelSchema, editor: Editor, equipmentText: string) {
  const equipment = equipmentText.trim()
  const inputs: SensorInputs = { equipment: equipment || null }
  const errors: string[] = []
  if ([...equipment].length > 255 || equipment.includes('\0')) errors.push('Equipment must be at most 255 characters and contain no NUL characters.')
  let populated = 0
  for (const name of schema.apc_features) {
    const number = parseSensor(editor[name] ?? '')
    if (number === undefined) errors.push(name + ' requires a finite number or a blank value.')
    else {
      inputs[name] = number
      if (number !== null) populated++
    }
  }
  if (!populated) errors.push('Enter at least one numerical APC value.')
  return { inputs, errors }
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function importInputs(schema: ModelSchema, json: string) {
  const fixture: unknown = JSON.parse(json)
  if (!object(fixture) || !object(fixture.inputs)) throw new Error('Choose a JSON file containing an inputs object.')
  if (fixture.model_version !== undefined && fixture.model_version !== schema.schema_version) throw new Error('This example is for a different model version.')
  const { inputs } = fixture
  const keys = [...schema.apc_features, 'equipment']
  if (Object.keys(inputs).length !== keys.length || !keys.every(key => Object.hasOwn(inputs, key))) {
    throw new Error('The inputs object must contain exactly the schema APC keys and equipment.')
  }
  const { equipment } = inputs
  if (equipment !== null && typeof equipment !== 'string') throw new Error('Equipment must be text or null.')
  const editor: Editor = Object.fromEntries(schema.apc_features.map(name => {
    const value = inputs[name]
    if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) {
      throw new Error(name + ' must be a finite JSON number or null.')
    }
    return [name, value === null ? '' : String(value)]
  }))
  const checked = prepareInputs(schema, editor, equipment ?? '')
  if (checked.errors.length) throw new Error(checked.errors[0])
  return { editor, equipment: equipment ?? '' }
}

export function groupFor(name: string) {
  const prefix = name.split('_')[0] ?? ''
  if (['AMPS', 'DCBIAS', 'OHM', 'POWER', 'VOLTS'].includes(prefix)) return 'Electrical and power'
  if (['FLOW', 'GAS1', 'GAS2', 'PRESS', 'RGA'].includes(prefix)) return 'Gas, flow and pressure'
  if (['TEMP', 'SPEED'].includes(prefix)) return 'Temperature and speed'
  if (['LIFE', 'UTILISATION', 'WAFERCOUNT'].includes(prefix)) return 'Lifetime and counts'
  return 'Process and time'
}
