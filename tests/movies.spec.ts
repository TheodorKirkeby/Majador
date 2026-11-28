import type { Page } from '@playwright/test'
import { expect, MAJA, movie, test, THEODOR } from './fake-backend.ts'

const TITANIC = {
  tmdb_id: 597,
  kind: 'movie',
  title: 'Titanic',
  year: 1997,
  summary: 'En ung kunstner og en overklassepige forelsker sig om bord på det dødsdømte skib.',
  poster_path: '/titanic.jpg',
}
const TITANS = {
  tmdb_id: 1,
  kind: 'series',
  title: 'Titans',
  year: 2018,
  summary: null,
  poster_path: null,
}
const ARRIVANO = {
  tmdb_id: 2,
  kind: 'movie',
  title: 'Arrivano i titani',
  year: 1962,
  summary: 'Italiensk eventyrfilm.',
  poster_path: '/arrivano.jpg',
}

async function openFilms(page: Page) {
  await page.getByRole('navigation', { name: 'Sider' }).getByRole('button', { name: 'Film' }).click()
}

async function openAddForm(page: Page) {
  await openFilms(page)
  await page.getByRole('button', { name: 'Tilføj film eller serie' }).click()
  return page.getByRole('dialog', { name: 'Tilføj film eller serie' })
}

const slider = (page: Page) => page.getByRole('slider', { name: 'Din bedømmelse fra 1 til 10' })

/** Taps the rating slider right above the number n on its scale. */
async function rate(page: Page, n: number) {
  const handle = 28 // the handle's width: its middle travels from 14px to width - 14px
  const box = (await slider(page).boundingBox())!
  await slider(page).click({
    position: { x: handle / 2 + ((box.width - handle) * (n - 1)) / 9, y: box.height / 2 },
  })
}

test('adding a film takes a title and one tap on a rating', async ({ page, backend, login }) => {
  await login()
  const form = await openAddForm(page)
  await form.getByLabel('Titel').fill('Druk')
  await rate(page, 8)
  await expect(form.locator('.rating-value')).toHaveText('8')
  await form.getByRole('button', { name: 'Tilføj', exact: true }).click()

  await expect(form).toBeHidden()
  const row = page.locator('.movie', { hasText: 'Druk' })
  await expect(row.locator('.movie-score')).toHaveText('8')
  await expect(row).toContainText('Theodor 8')
  await expect(row).toContainText('Maja –')

  await expect.poll(() => backend.movies.length).toBe(1)
  expect(backend.movies[0]).toMatchObject({ title: 'Druk', kind: 'movie', added_by: THEODOR.id })
  await expect
    .poll(() => backend.ratings)
    .toEqual([{ movie_id: backend.movies[0].id, user_id: THEODOR.id, rating: 8 }])
  await expect.poll(() => backend.pushes).toEqual([{ type: 'movie.added', ids: [backend.movies[0].id] }])
})

test('a rating is required when adding', async ({ page, backend, login }) => {
  await login()
  const form = await openAddForm(page)
  await form.getByLabel('Titel').fill('Druk')
  await form.getByRole('button', { name: 'Tilføj', exact: true }).click()

  await expect(form.getByText('Vælg en bedømmelse fra 1 til 10.')).toBeVisible()
  expect(backend.movies).toEqual([])
})

test('+ and − move the rating a tenth at a time, giving ratings like 7,5', async ({
  page,
  backend,
  login,
}) => {
  await login()
  const form = await openAddForm(page)
  const value = form.locator('.rating-value')
  const up = form.getByRole('button', { name: '0,1 højere' })
  const down = form.getByRole('button', { name: '0,1 lavere' })

  // Nothing to step from until a rating is given.
  await expect(value).toHaveText('–')
  await expect(up).toBeDisabled()
  await expect(down).toBeDisabled()

  await form.getByLabel('Titel').fill('Severance')
  await rate(page, 7)
  for (let i = 0; i < 6; i++) await up.click()
  await expect(value).toHaveText('7,6')
  await down.click()
  await expect(value).toHaveText('7,5')
  await form.getByRole('button', { name: 'Serie' }).click()
  await form.getByRole('button', { name: 'Tilføj', exact: true }).click()

  await expect(page.locator('.movie', { hasText: 'Severance' }).locator('.movie-score')).toHaveText('7,5')
  await expect.poll(() => backend.ratings.map((r) => r.rating)).toEqual([7.5])
  expect(backend.movies[0].kind).toBe('series')
})

test('where it was watched is picked from a drawer, and the opinion is saved', async ({
  page,
  backend,
  login,
}) => {
  await login()
  const form = await openAddForm(page)
  await form.getByLabel('Titel').fill('Druk')
  await rate(page, 9)

  await form.locator('.field-button').click()
  const places = page.getByRole('dialog', { name: 'Hvor så I den?' })
  for (const place of ['Netflix', 'Sky', 'HBO', 'Disney+', 'DR', 'Viaplay', 'TV 2', 'Biografen', 'Andet']) {
    await expect(places.getByRole('button', { name: place, exact: true })).toBeVisible()
  }
  await places.getByRole('button', { name: 'Biografen' }).click()
  await expect(places).toBeHidden()
  await expect(form.locator('.field-button')).toHaveText('Biografen')

  await form.getByLabel('Hvad synes I?').fill('Mads Mikkelsen danser.')
  await form.getByRole('button', { name: 'Tilføj', exact: true }).click()

  const row = page.locator('.movie', { hasText: 'Druk' })
  await expect(row).toContainText('Film · Biografen')
  await expect(row).toContainText('Mads Mikkelsen danser.')
  await expect.poll(() => backend.movies[0]?.watched_on).toBe('cinema')
  expect(backend.movies[0].description).toBe('Mads Mikkelsen danser.')
})

test('typing a title shows a loading line, then suggestions that are fully visible', async ({
  page,
  backend,
  login,
}) => {
  backend.tmdb.results = [TITANIC, TITANS, ARRIVANO]
  backend.tmdb.delay = 400
  await login()
  // As short as a phone screen with the keyboard open.
  await page.setViewportSize({ width: 412, height: 460 })
  const form = await openAddForm(page)
  await form.getByLabel('Titel').fill('Titani')

  await expect(form.getByText('Søger efter forslag…')).toBeVisible()
  const list = form.getByRole('list', { name: 'Forslag fra TMDB' })
  await expect(list.getByRole('button')).toHaveCount(3)
  await expect(form.getByText('Søger efter forslag…')).toBeHidden()
  expect(backend.tmdb.queries).toEqual(['Titani'])

  // Not squeezed: the list is as tall as its three rows.
  const height = await list.evaluate((el) => el.getBoundingClientRect().height)
  const rows = await list.evaluate((el) =>
    [...el.children].reduce((sum, li) => sum + li.getBoundingClientRect().height, 0),
  )
  expect(rows).toBeGreaterThan(3 * 40)
  expect(height).toBeGreaterThanOrEqual(rows)
  await expect(list.getByRole('button', { name: /Titanic/ })).toBeInViewport({ ratio: 1 })
})

test('picking a suggestion stores title, summary, poster and year', async ({ page, backend, login }) => {
  backend.tmdb.results = [TITANIC, TITANS]
  await login()
  const form = await openAddForm(page)
  await form.getByLabel('Titel').fill('titan')
  await form.getByRole('button', { name: /Titanic/ }).click()

  await expect(form.getByLabel('Titel')).toHaveValue('Titanic')
  await expect(form.getByRole('list', { name: 'Forslag fra TMDB' })).toBeHidden()
  await expect(form.getByText(TITANIC.summary)).toBeVisible()
  await expect(form.getByRole('button', { name: 'Fjern resumé og plakat' })).toHaveCount(0)
  await rate(page, 10)
  await form.getByRole('button', { name: 'Tilføj', exact: true }).click()

  const row = page.locator('.movie', { hasText: 'Titanic' })
  await expect(row).toContainText('Film · 1997')
  await expect(row).toContainText(TITANIC.summary)
  await expect(row.locator('img.poster')).toHaveAttribute('src', /image\.tmdb\.org.*\/titanic\.jpg$/)
  await expect.poll(() => backend.movies[0]).toMatchObject({
    title: 'Titanic',
    tmdb_id: 597,
    year: 1997,
    summary: TITANIC.summary,
    poster_path: '/titanic.jpg',
  })
})

test('picking a series suggestion switches the form to Serie', async ({ page, backend, login }) => {
  backend.tmdb.results = [TITANS]
  await login()
  const form = await openAddForm(page)
  await form.getByLabel('Titel').fill('titans')
  await form.getByRole('button', { name: /Titans/ }).click()
  await expect(form.getByRole('button', { name: 'Serie' })).toHaveAttribute('aria-pressed', 'true')
})

test('a film can still be added when the lookup fails or finds nothing', async ({
  page,
  backend,
  login,
}) => {
  backend.tmdb.fail = true
  await login()
  const form = await openAddForm(page)
  await form.getByLabel('Titel').fill('Hjemmevideo')
  await expect(form.getByText('Kunne ikke hente forslag.')).toBeVisible()

  backend.tmdb.fail = false
  await form.getByLabel('Titel').fill('Hjemmevideo 2')
  await expect(form.getByText('Ingen forslag fra TMDB.')).toBeVisible()

  await rate(page, 6)
  await form.getByRole('button', { name: 'Tilføj', exact: true }).click()
  await expect(page.locator('.movie', { hasText: 'Hjemmevideo 2' })).toBeVisible()
  await expect.poll(() => backend.movies[0]).toMatchObject({ title: 'Hjemmevideo 2', tmdb_id: null })
})

test("the other person's film can be rated, and the big number is the average", async ({
  page,
  backend,
  login,
}) => {
  const dune = movie('Dune', { watched_on: 'cinema' })
  backend.movies.push(dune)
  backend.ratings.push({ movie_id: dune.id, user_id: MAJA.id, rating: 9 })
  await login()
  await openFilms(page)

  const row = page.locator('.movie', { hasText: 'Dune' })
  await expect(row.locator('.movie-score')).toHaveText('9')
  await row.click()

  const form = page.getByRole('dialog', { name: 'Film eller serie' })
  await expect(form.getByText('Maja gav 9.')).toBeVisible()
  await expect(form.getByText(/Tilføjet af Maja/)).toBeVisible()
  await rate(page, 6)
  await form.getByRole('button', { name: 'Gem' }).click()

  await expect(row.locator('.movie-score')).toHaveText('7,5')
  await expect(row).toContainText('Theodor 6')
  await expect
    .poll(() => backend.ratings)
    .toContainEqual({ movie_id: dune.id, user_id: THEODOR.id, rating: 6 })
  // Maja's rating is untouched, and rating someone's film is not announced.
  expect(backend.ratings).toContainEqual({ movie_id: dune.id, user_id: MAJA.id, rating: 9 })
  expect(backend.pushes).toEqual([])
})

test('an existing rating opens as it was, and the slider moves it in whole numbers', async ({
  page,
  backend,
  login,
}) => {
  const dune = movie('Dune')
  backend.movies.push(dune)
  backend.ratings.push({ movie_id: dune.id, user_id: THEODOR.id, rating: 8.5 })
  await login()
  await openFilms(page)
  await page.locator('.movie', { hasText: 'Dune' }).click()

  const form = page.getByRole('dialog', { name: 'Film eller serie' })
  const value = form.locator('.rating-value')
  await expect(value).toHaveText('8,5')
  await expect(slider(page)).toHaveValue('85')

  // A tap a little off the mark still lands on the whole number.
  const box = (await slider(page).boundingBox())!
  await slider(page).click({ position: { x: 14 + ((box.width - 28) * 3.2) / 9, y: box.height / 2 } })
  await expect(value).toHaveText('4')
  // The arrow keys are precise enough for tenths.
  await slider(page).press('ArrowRight')
  await expect(value).toHaveText('4,1')

  await form.getByRole('button', { name: 'Gem' }).click()
  await expect.poll(() => backend.ratings.map((r) => r.rating)).toEqual([4.1])
})

test('a rating given by mistake can be taken back', async ({ page, backend, login }) => {
  const dune = movie('Dune')
  backend.movies.push(dune)
  backend.ratings.push(
    { movie_id: dune.id, user_id: MAJA.id, rating: 9 },
    { movie_id: dune.id, user_id: THEODOR.id, rating: 6 },
  )
  await login()
  await openFilms(page)
  const row = page.locator('.movie', { hasText: 'Dune' })
  await expect(row.locator('.movie-score')).toHaveText('7,5')
  await row.click()

  const form = page.getByRole('dialog', { name: 'Film eller serie' })
  const value = form.locator('.rating-value')
  const takeBack = form.getByRole('button', { name: 'Fjern bedømmelse' })
  await expect(value).toHaveText('6')
  await takeBack.click()
  await expect(value).toHaveText('–')
  // Nothing left to take back, and nothing is saved before "Gem".
  await expect(takeBack).toBeHidden()
  expect(backend.ratings).toHaveLength(2)
  await form.getByRole('button', { name: 'Gem' }).click()

  // Back to "only Maja has seen it": her rating alone is the score.
  await expect(row).toContainText('Theodor –')
  await expect(row.locator('.movie-score')).toHaveText('9')
  await expect
    .poll(() => backend.ratings)
    .toEqual([{ movie_id: dune.id, user_id: MAJA.id, rating: 9 }])

  // It can be rated again later.
  await expect(form).toBeHidden()
  await row.click()
  await expect(value).toHaveText('–')
  await expect(takeBack).toBeHidden()
  await rate(page, 8)
  await form.getByRole('button', { name: 'Gem' }).click()
  await expect(row).toContainText('Theodor 8')
  await expect
    .poll(() => backend.ratings)
    .toContainEqual({ movie_id: dune.id, user_id: THEODOR.id, rating: 8 })
})

test('a new film still needs its first rating: nothing to take back there', async ({ page, login }) => {
  await login()
  const form = await openAddForm(page)
  await form.getByLabel('Titel').fill('Druk')
  await rate(page, 8)
  await expect(form.getByRole('button', { name: 'Fjern bedømmelse' })).toHaveCount(0)
})

test('the film form has no "valgfrit" on its labels', async ({ page, login }) => {
  await login()
  const form = await openAddForm(page)
  await expect(form.locator('label', { hasText: 'Hvor så I den?' })).toBeVisible()
  await expect(form.getByLabel('Hvad synes I?', { exact: true })).toBeVisible()
  await expect(form.getByText(/valgfrit/i)).toHaveCount(0)
})

test('the phone\'s Back button closes the top layer only', async ({ page, backend, login }) => {
  backend.movies.push(movie('Dune'))
  await login()
  await openFilms(page)

  // Drawer on drawer: Back closes the place picker, then the form.
  await page.locator('.movie', { hasText: 'Dune' }).click()
  const form = page.getByRole('dialog', { name: 'Film eller serie' })
  await form.locator('.field-button').click()
  const places = page.getByRole('dialog', { name: 'Hvor så I den?' })
  await expect(places).toBeVisible()
  await page.goBack()
  await expect(places).toBeHidden()
  await expect(form).toBeVisible()
  await page.goBack()
  await expect(form).toBeHidden()

  // Closing from the screen leaves nothing behind for Back to trip over.
  await page.locator('.movie', { hasText: 'Dune' }).click()
  await form.getByRole('button', { name: 'Annuller' }).click()
  await expect(form).toBeHidden()

  await page.getByRole('button', { name: 'Søg i film og serier' }).click()
  const search = page.getByRole('dialog', { name: 'Søg i film og serier' })
  await expect(search).toBeVisible()
  await page.goBack()
  await expect(search).toBeHidden()

  await page.getByRole('button', { name: 'Indstillinger' }).click()
  const settings = page.getByRole('heading', { name: 'Denne enhed' })
  await expect(settings).toBeVisible()
  await page.goBack()
  await expect(settings).toBeHidden()

  // Still in the app, on the film list.
  await expect(page.locator('.movie', { hasText: 'Dune' })).toBeVisible()
})

test('details can be edited, and an old film can be matched with TMDB afterwards', async ({
  page,
  backend,
  login,
}) => {
  const old = movie('Titanik')
  backend.movies.push(old)
  backend.tmdb.results = [TITANIC]
  await login()
  await openFilms(page)
  await page.locator('.movie', { hasText: 'Titanik' }).click()

  const form = page.getByRole('dialog', { name: 'Film eller serie' })
  await form.getByRole('button', { name: 'Find resumé og plakat' }).click()
  await form.getByRole('button', { name: /Titanic/ }).click()
  await form.getByRole('button', { name: 'Gem' }).click()

  await expect(page.locator('.movie', { hasText: 'Titanic' })).toContainText(TITANIC.summary)
  await expect.poll(() => backend.movies[0]).toMatchObject({ title: 'Titanic', tmdb_id: 597 })
})

test('deleting a film takes two taps', async ({ page, backend, login }) => {
  backend.movies.push(movie('Dune'))
  await login()
  await openFilms(page)
  await page.locator('.movie', { hasText: 'Dune' }).click()

  const form = page.getByRole('dialog', { name: 'Film eller serie' })
  await form.getByRole('button', { name: 'Slet' }).click()
  expect(backend.movies).toHaveLength(1)
  await form.getByRole('button', { name: 'Tryk igen for at slette' }).click()

  await expect(page.getByText('Ingen film eller serier endnu')).toBeVisible()
  await expect.poll(() => backend.movies).toEqual([])
})

test('search opens from the top bar, filters the list and opens a film', async ({
  page,
  backend,
  login,
}) => {
  backend.movies.push(
    movie('Dune', { summary: 'Ørkenplaneten Arrakis.' }),
    movie('Druk', { watched_on: 'netflix' }),
    movie('Severance', { kind: 'series' }),
  )
  await login()
  await openFilms(page)
  await page.getByRole('button', { name: 'Søg i film og serier' }).click()

  const search = page.getByRole('dialog', { name: 'Søg i film og serier' })
  const box = search.getByRole('searchbox')
  await expect(box).toBeFocused()
  await expect(search.locator('.movie')).toHaveCount(3)

  await box.fill('dr')
  await expect(search.locator('.movie')).toHaveText([/Druk/])
  await box.fill('arrakis')
  await expect(search.locator('.movie')).toHaveText([/Dune/])
  await box.fill('netflix')
  await expect(search.locator('.movie')).toHaveText([/Druk/])
  await box.fill('serie')
  await expect(search.locator('.movie')).toHaveText([/Severance/])
  await box.fill('findes ikke')
  await expect(search.getByText('Ingen resultater.')).toBeVisible()

  await box.fill('dune')
  await search.locator('.movie').click()
  await expect(page.getByRole('dialog', { name: 'Film eller serie' }).getByLabel('Titel')).toHaveValue('Dune')
  await page.getByRole('button', { name: 'Annuller' }).click()

  await search.getByRole('button', { name: 'Luk' }).click()
  await expect(search).toBeHidden()
})

test('the page behind an open drawer or the search screen cannot be scrolled', async ({
  page,
  backend,
  login,
}) => {
  for (let i = 0; i < 25; i++) backend.movies.push(movie(`Film ${i}`))
  await login()
  await openFilms(page)
  await expect(page.locator('.movie')).toHaveCount(25)
  const pageScroll = () => page.evaluate(() => getComputedStyle(document.documentElement).overflowY)
  const scrollY = () => page.evaluate(() => window.scrollY)
  expect(await pageScroll()).not.toBe('hidden')

  await page.getByRole('button', { name: 'Tilføj film eller serie' }).click()
  expect(await pageScroll()).toBe('hidden')
  await page.mouse.move(200, 400)
  await page.mouse.wheel(0, 600)
  await page.waitForTimeout(200)
  expect(await scrollY()).toBe(0)

  // Free again once the drawer has slid away.
  await page.getByRole('button', { name: 'Annuller' }).click()
  await expect.poll(pageScroll).not.toBe('hidden')

  await page.getByRole('button', { name: 'Søg i film og serier' }).click()
  expect(await pageScroll()).toBe('hidden')
})

test('films are cached and shown without signal', async ({ page, backend, login }) => {
  backend.movies.push(movie('Dune'))
  await login()
  await openFilms(page)
  await expect(page.locator('.movie', { hasText: 'Dune' })).toBeVisible()

  backend.offline = true
  await page.reload()
  await openFilms(page)
  await expect(page.locator('.movie', { hasText: 'Dune' })).toBeVisible()
  // The database client retries a failed read a few times before giving up.
  await expect(page.getByText('Ingen forbindelse.')).toBeVisible({ timeout: 30_000 })
})
