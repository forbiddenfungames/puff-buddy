import './register'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SetupScreen } from '../../src/screens/SetupScreen'
import type { Session } from '../../src/types'
import type { StartInput } from '../../src/sessionRules'
import { resetBrowser } from './helpers'

afterEach(resetBrowser)

function openSetup(sessions: Pick<Session, 'strain'>[] = []) {
  const started: StartInput[] = []
  const view = render(<SetupScreen onStart={input => started.push(input)} sessions={sessions as Session[]} />)
  return { started, ...view }
}

const strainInput = () => screen.getByRole('combobox', { name: 'Strain' })
const selectedOption = () =>
  screen.getAllByRole('option').filter(option => option.getAttribute('aria-selected') === 'true')
const onlySelected = (option: HTMLElement) => selectedOption().length === 1 && selectedOption()[0] === option

test('arrow keys move through catalog matches and Enter chooses the highlighted strain', async () => {
  const user = userEvent.setup()
  const { started } = openSetup()
  await user.type(strainInput(), 'blue dream')
  const exact = await screen.findByRole('option', { name: /^Blue Dream\s*hybrid/ })
  assert.equal(strainInput().getAttribute('aria-expanded'), 'true')
  assert.ok(onlySelected(exact), 'the exact match is first and highlighted')

  await user.keyboard('{ArrowDown}')
  assert.equal(selectedOption().length, 1)
  assert.ok(selectedOption()[0] !== exact)
  await user.keyboard('{ArrowUp}')
  assert.ok(onlySelected(exact))
  await user.keyboard('{Enter}')

  assert.ok(!screen.queryByRole('listbox'))
  assert.ok(screen.getByText('Blue Dream'))
  assert.ok(await screen.findByText(/★ on Leafly/))
  assert.equal(started.length, 0, 'choosing a strain does not submit the form')

  await user.type(screen.getByLabelText('Total grams'), '0.5')
  await user.click(screen.getByRole('button', { name: /Log first puff/ }))
  assert.equal(started.length, 1)
  assert.deepEqual(started[0].strain, { name: 'Blue Dream', type: 'hybrid' })
  assert.equal(started[0].grams, 0.5)
  assert.match(started[0].date, /^\d{4}-\d{2}-\d{2}$/)
})

test('a name outside the catalog can be used as a custom strain from the keyboard', async () => {
  const user = userEvent.setup()
  const { started } = openSetup()
  await user.type(strainInput(), 'Homegrown #7')
  const custom = await screen.findByRole('option', { name: /Use “Homegrown #7” as a custom strain/ })
  // The custom entry is always last, so one step up from the first row reaches it.
  await user.keyboard('{ArrowUp}')
  assert.ok(onlySelected(custom))
  await user.keyboard('{Enter}')

  assert.ok(screen.getByText('manually added'))
  await user.type(screen.getByLabelText('Total grams'), '1')
  await user.click(screen.getByRole('button', { name: /Log first puff/ }))
  assert.deepEqual(started[0].strain, { name: 'Homegrown #7', type: 'unknown', custom: true })
})

test('custom strains from earlier sessions are offered before catalog matches', async () => {
  const user = userEvent.setup()
  openSetup([{ strain: { name: 'Garden Mix', type: 'unknown', custom: true } }])
  await user.type(strainInput(), 'gard')
  const saved = await screen.findByRole('option', { name: /^Garden Mix\s*saved custom/ })
  assert.ok(screen.getAllByRole('option')[0] === saved)
})

test('Escape closes the suggestions and typing opens them again', async () => {
  const user = userEvent.setup()
  openSetup()
  await user.type(strainInput(), 'haze')
  await screen.findByRole('listbox')
  await user.keyboard('{Escape}')
  assert.ok(!screen.queryByRole('listbox'))
  assert.equal(strainInput().getAttribute('aria-expanded'), 'false')
  await user.keyboard('x')
  assert.ok(screen.getByRole('listbox'))
})

test('the search field points screen readers at the highlighted option', async () => {
  const user = userEvent.setup()
  openSetup()
  const announced = () => document.getElementById(strainInput().getAttribute('aria-activedescendant') ?? '')
  assert.ok(!announced())

  await user.type(strainInput(), 'blue dre')
  await screen.findByRole('option', { name: /Use “blue dre” as a custom strain/ })
  await screen.findAllByText(/Showing \d+ of/)
  const options = screen.getAllByRole('option')
  assert.equal(new Set(options.map(option => option.id)).size, options.length, 'every option has its own id')
  assert.ok(announced() === options[0])
  await user.keyboard('{ArrowDown}')
  assert.ok(announced() === options[1])
  await user.keyboard('{ArrowUp}{ArrowUp}')
  assert.ok(announced() === options[options.length - 1], 'the custom entry is announced too')

  await user.keyboard('{Escape}')
  assert.equal(strainInput().hasAttribute('aria-activedescendant'), false)
})

test('arrow keys keep the highlighted option in view without losing the custom entry', async t => {
  const user = userEvent.setup()
  const scrolled: string[] = []
  t.mock.method(Element.prototype, 'scrollIntoView', function (this: Element) {
    scrolled.push(this.id)
  })
  const { started } = openSetup()
  await user.type(strainInput(), 'blue dre')
  await screen.findAllByText(/Showing \d+ of/)
  await user.keyboard('{ArrowDown}')
  assert.deepEqual(scrolled, [selectedOption()[0].id])

  await user.clear(strainInput())
  await user.type(strainInput(), 'haz')
  await screen.findByText(/Showing 8 of/)
  await user.keyboard('{ArrowUp}')
  assert.equal(scrolled.at(-1), selectedOption()[0].id)
  // Reaching the bottom normally loads more strains above the custom entry.
  fireEvent.scroll(screen.getByRole('listbox'))
  assert.match(selectedOption()[0].textContent, /Use “haz” as a custom strain/)
  await user.keyboard('{Enter}')
  assert.ok(screen.getByText('manually added'))
  assert.equal(started.length, 0)
})

test('leaving the search field closes the list at once, and coming straight back keeps it open', async () => {
  const user = userEvent.setup()
  openSetup()
  await user.type(strainInput(), 'haze')
  await screen.findByRole('listbox')
  fireEvent.blur(strainInput())
  assert.ok(!screen.queryByRole('listbox'))

  fireEvent.focus(strainInput())
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.ok(screen.getByRole('listbox'), 'no leftover timer closes the reopened list')
})

test('the form explains what is missing and accepts a comma as the decimal separator', async () => {
  const user = userEvent.setup()
  const { started } = openSetup()
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: /Log first puff/ })
  assert.equal(submit.disabled, true)
  assert.ok(screen.getByText('Choose a strain and enter the amount.'))

  const grams = screen.getByLabelText('Total grams')
  await user.type(grams, 'half')
  assert.ok(screen.getByText('Enter a positive amount, like 0.5 or 0,5.'))
  assert.equal(grams.getAttribute('aria-invalid'), 'true')
  await user.clear(grams)
  await user.type(grams, '0,25')
  assert.ok(screen.getByText('Choose a strain.'))
  assert.equal(screen.getByRole('button', { name: '0.25 g' }).getAttribute('aria-pressed'), 'true')

  await user.type(strainInput(), 'Homegrown #7')
  await user.click(await screen.findByRole('option', { name: /as a custom strain/ }))
  assert.equal(submit.disabled, false)
  await user.click(submit)
  assert.equal(started[0].grams, 0.25)
})

test('the chosen strain and amount survive a reload, and Change offers the last strain again', async () => {
  const user = userEvent.setup()
  const first = openSetup()
  await user.type(strainInput(), 'Homegrown #7')
  await user.click(await screen.findByRole('option', { name: /as a custom strain/ }))
  await user.click(screen.getByRole('button', { name: '1.5 g' }))
  first.unmount()

  openSetup()
  assert.ok(screen.getByText('Homegrown #7'))
  assert.equal(screen.getByLabelText<HTMLInputElement>('Total grams').value, '1.5')

  await user.click(screen.getByRole('button', { name: 'Change' }))
  assert.equal((strainInput() as HTMLInputElement).value, '', 'the search starts empty')
  await user.click(screen.getByRole('button', { name: 'Use Homegrown #7 again' }))
  assert.ok(screen.getByText('manually added'))
})
