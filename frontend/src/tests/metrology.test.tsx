import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import App from '../app/App'
import { importInputs } from '../features/metrology/inputs'
import { envelope, ready, token, user } from './fixtures'

const schema = {
  schema_version: '1.0.0',
  apc_features: ['AMPS_TARGET_RECIPE_A', 'PRESS_CHAMBER_DEP1_S', 'TEMP_RECIPE'],
  fields: { equipment: { known_categories: ['equipment_1'] } },
}
const warnings = {
  has_warning: true, codes: ['UNKNOWN_EQUIPMENT'], missing_apc_inputs: 1,
  extreme_apc_inputs: 0, constant_feature_deviations: 0, previously_unobserved_features: 0,
  calibrated_uncertainty: false,
}
const record = { row_index: 0, equipment: 'other', predictions: { mean_thickness: 152.13, mean_resistance: 0.00281 }, warnings }
const prediction = {
  job_id: 'test-job', wafer_id: 'test-wafer', prediction_id: 'test-prediction', records: [record],
  record_count: 1, model_version: '1.0.0', output_scale: 'dataset_units',
  interpretation: 'Virtual metrology estimates for engineering review; not wafer acceptance decisions.',
}
const fixture = { model_version: '1.0.0', inputs: {
  AMPS_TARGET_RECIPE_A: 0, PRESS_CHAMBER_DEP1_S: 0.001, TEMP_RECIPE: null, equipment: 'other',
}, expected_predictions: { mean_thickness: 10 } }
const fetchMock = vi.fn<typeof fetch>()
const send = vi.fn<(options: RequestInit) => Promise<Response>>()

beforeEach(() => {
  send.mockReset()
  fetchMock.mockImplementation(async (input, options) => {
    switch (new URL(String(input)).pathname) {
      case '/api/v1/auth/login': return Response.json(token)
      case '/api/v1/auth/me': return Response.json(user)
      case '/health/ready': return Response.json(ready)
      case '/api/v1/models/schema': return Response.json(schema)
      case '/api/v1/predictions': return send(options!)
      default: throw new Error('Unexpected test request')
    }
  })
  vi.stubGlobal('fetch', fetchMock)
})

async function open() {
  const interaction = userEvent.setup()
  render(<MemoryRouter initialEntries={['/app/metrology']}><App /></MemoryRouter>)
  fireEvent.change(await screen.findByLabelText('Email address'), { target: { value: user.email } })
  fireEvent.change(screen.getByLabelText('Password', { selector: 'input' }), { target: { value: 'synthetic password' } })
  await interaction.click(screen.getByRole('button', { name: 'Sign in' }))
  await screen.findByRole('heading', { name: 'Parameter editor' }, { timeout: 3_000 })
  return interaction
}

it('imports numeric or null fixture inputs and rejects booleans, numeric strings and extra fields', () => {
  expect(importInputs(schema, JSON.stringify(fixture)).editor).toEqual({
    AMPS_TARGET_RECIPE_A: '0', PRESS_CHAMBER_DEP1_S: '0.001', TEMP_RECIPE: '',
  })
  for (const value of [true, '0.001', Infinity]) {
    const json = JSON.stringify({ inputs: { ...fixture.inputs, PRESS_CHAMBER_DEP1_S: value } }).replace('"PRESS_CHAMBER_DEP1_S":null', '"PRESS_CHAMBER_DEP1_S":1e400')
    expect(() => importInputs(schema, json)).toThrow('finite JSON number')
  }
  expect(() => importInputs(schema, JSON.stringify({ inputs: { ...fixture.inputs, mean_thickness: 22 } }))).toThrow('exactly')
})

it('uses the schema editor, rejects bad numbers and sends the full imported snapshot once', async () => {
  const interaction = await open()
  const search = screen.getByLabelText('Find APC parameters')
  fireEvent.change(search, { target: { value: 'AMPS_TARGET_RECIPE_A' } })
  const sensor = screen.getByLabelText('AMPS_TARGET_RECIPE_A')
  fireEvent.change(sensor, { target: { value: 'Infinity' } })
  await interaction.click(screen.getByRole('button', { name: 'Run prediction' }))
  expect(screen.getByRole('alert')).toHaveTextContent('requires a finite number')
  expect(send).not.toHaveBeenCalled()
  const file = new File([JSON.stringify(fixture)], 'inference_fixture.json', { type: 'application/json' })
  Object.defineProperty(file, 'text', { value: async () => JSON.stringify(fixture) })
  await interaction.upload(screen.getByLabelText('JSON file'), file)
  expect(await screen.findByText('inference_fixture.json', { exact: true })).toBeVisible()
  expect(await screen.findByText('2 populated · 1 missing')).toBeVisible()
  fireEvent.change(search, { target: { value: 'Gas, flow' } })
  const pressure = screen.getByLabelText('PRESS_CHAMBER_DEP1_S')
  fireEvent.change(pressure, { target: { value: '1e-3' } })
  let succeed!: (value: Response) => void
  send.mockImplementation(() => new Promise(resolve => { succeed = resolve }))
  const submit = screen.getByRole('button', { name: 'Run prediction' })
  await interaction.dblClick(submit)
  expect(send).toHaveBeenCalledTimes(1)
  const req = send.mock.calls[0]![0]
  expect(JSON.parse(String(req.body))).toEqual({ inputs: fixture.inputs })
  expect(new Headers(req.headers).get('Idempotency-Key')).toBeTruthy()
  succeed(Response.json(prediction))
  expect(await screen.findByText('Prediction saved')).toBeVisible()
  expect(screen.getByText('152.13')).toBeVisible()
  expect(screen.getByText('0.00281')).toBeVisible()
  expect(screen.getByText('UNKNOWN_EQUIPMENT')).toBeVisible()
  expect(screen.getByText('test-wafer')).toBeVisible()
  await interaction.click(screen.getByRole('button', { name: 'Remove file' }))
  expect(screen.queryByText('inference_fixture.json', { exact: true })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Choose JSON file' })).toHaveFocus()
  expect(pressure).toHaveValue('1e-3')
  expect(screen.queryByText(/results belong to the previous submission/)).not.toBeInTheDocument()
  await interaction.click(screen.getByRole('button', { name: 'Reset inputs' }))
  expect(screen.getByText(/results belong to the previous submission/)).toBeVisible()
})

it('retains the prior imported file across failed replacements and accepts the same file again', async () => {
  const interaction = await open()
  const input = screen.getByLabelText('JSON file')
  function jsonFile(name: string, raw: string) {
    const file = new File([raw], name, { type: 'application/json' })
    Object.defineProperty(file, 'text', { value: async () => raw })
    return file
  }
  const first = jsonFile('first.json', JSON.stringify(fixture))
  await interaction.upload(input, first)
  expect(await screen.findByText('first.json')).toBeVisible()
  await interaction.type(screen.getByLabelText('Find APC parameters'), 'AMPS_TARGET_RECIPE_A')
  fireEvent.change(screen.getByLabelText('AMPS_TARGET_RECIPE_A'), { target: { value: '2' } })
  expect(screen.getByText('Imported · inputs edited')).toBeVisible()
  for (const [raw, message] of [['{', 'invalid JSON'], ['{}', 'inputs object']]) {
    await interaction.upload(input, jsonFile('bad.json', raw!))
    expect(await screen.findByRole('alert')).toHaveTextContent(message!)
    expect(screen.getByText('first.json')).toBeVisible()
    expect(screen.queryByText('bad.json')).not.toBeInTheDocument()
    expect(screen.getByLabelText('AMPS_TARGET_RECIPE_A')).toHaveValue('2')
  }
  await interaction.upload(input, first)
  expect(await screen.findByText('Imported', { exact: true })).toBeVisible()
  await interaction.upload(input, jsonFile('replacement.json', JSON.stringify({ inputs: { ...fixture.inputs, equipment: 'equipment_1' } })))
  expect(await screen.findByText('replacement.json')).toBeVisible()
  expect(screen.queryByText('first.json')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Equipment')).toHaveValue('equipment_1')
})

it('shows API errors and reuses the original key and payload on explicit uncertain retry', async () => {
  const interaction = await open()
  send.mockResolvedValueOnce(Response.json(envelope('model_busy', 'Model is busy'), { status: 503 }))
    .mockResolvedValueOnce(Response.json(prediction))
    .mockResolvedValueOnce(Response.json(envelope('validation_error', 'Invalid inputs'), { status: 422 }))
  await interaction.type(screen.getByLabelText('Find APC parameters'), 'AMPS_TARGET_RECIPE_A')
  const sensor = screen.getByLabelText('AMPS_TARGET_RECIPE_A')
  fireEvent.change(sensor, { target: { value: '.4' } })
  await interaction.click(screen.getByRole('button', { name: 'Run prediction' }))
  expect(await screen.findByText('Model is busy')).toBeVisible()
  fireEvent.change(sensor, { target: { value: '.5' } })
  await interaction.click(screen.getByRole('button', { name: 'Retry previous submission' }))
  await waitFor(() => expect(screen.getByText('Prediction saved')).toBeVisible())
  const first = send.mock.calls[0]![0]
  const second = send.mock.calls[1]![0]
  expect(second.body).toEqual(first.body)
  expect(second.headers).toEqual(first.headers)
  await interaction.click(screen.getByRole('button', { name: 'Run prediction' }))
  expect(await screen.findByText('Invalid inputs')).toBeVisible()
  expect(new Headers(send.mock.calls[2]![0].headers).get('Idempotency-Key')).not.toEqual(new Headers(first.headers).get('Idempotency-Key'))
})
