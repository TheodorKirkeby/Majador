import type { Locator, Page } from '@playwright/test'
import { expect, MAJA, photo, PIXEL, project, test, THEODOR } from './fake-backend.ts'

async function openProjects(page: Page) {
  await page
    .getByRole('navigation', { name: 'Sider' })
    .getByRole('button', { name: 'Projekter' })
    .click()
}

async function openAddForm(page: Page) {
  await openProjects(page)
  await page.getByRole('button', { name: 'Tilføj projekt' }).click()
  return page.getByRole('dialog', { name: 'Tilføj projekt' })
}

/** Picks a photo in the form, as if from the phone's gallery. */
async function addPhoto(form: Locator, name = 'bord.png') {
  await form.locator('input[type=file]').setInputFiles({ name, mimeType: 'image/png', buffer: PIXEL })
}

test('adding a project takes a title; notes are saved with it', async ({ page, backend, login }) => {
  await login()
  const form = await openAddForm(page)
  await form.getByLabel('Titel').fill('Hæve-sænke-bord')
  await form.getByLabel('Noter').fill('160 cm bredt, egetræ.')
  await form.getByRole('button', { name: 'Tilføj', exact: true }).click()

  await expect(form).toBeHidden()
  const row = page.locator('.project', { hasText: 'Hæve-sænke-bord' })
  await expect(row).toContainText('160 cm bredt, egetræ.')
  await expect(row).toContainText('Theodor')
  await expect(page.getByRole('button', { name: 'Skal laves (1)' })).toBeVisible()

  await expect.poll(() => backend.projects.length).toBe(1)
  expect(backend.projects[0]).toMatchObject({
    title: 'Hæve-sænke-bord',
    notes: '160 cm bredt, egetræ.',
    done_at: null,
    added_by: THEODOR.id,
  })
  // The other person is told about it.
  await expect
    .poll(() => backend.pushes)
    .toEqual([{ type: 'project.added', ids: [backend.projects[0].id] }])
})

test('a photo is shrunk to a JPEG, uploaded and shown on the project', async ({
  page,
  backend,
  login,
}) => {
  await login()
  const form = await openAddForm(page)
  await form.getByLabel('Titel').fill('3D-print: krog til cyklen')
  const upload = page.waitForRequest((r) => r.url().includes('/storage/v1/object/majador-projects/'))
  await addPhoto(form)
  expect((await upload).postDataBuffer()?.includes(Buffer.from('image/jpeg'))).toBe(true)

  // Uploaded and visible before the project itself is saved.
  await expect(form.locator('.photos img')).toHaveCount(1)
  expect(backend.files).toHaveLength(1)
  expect(backend.images).toEqual([])

  await form.getByRole('button', { name: 'Tilføj', exact: true }).click()
  const row = page.locator('.project', { hasText: 'krog til cyklen' })
  await expect(row.locator('img.thumb')).toBeVisible()

  await expect.poll(() => backend.images.length).toBe(1)
  const id = backend.projects[0].id
  expect(backend.images[0]).toMatchObject({ project_id: id, path: backend.files[0] })
  expect(backend.files[0]).toMatch(new RegExp(`^${id}/[0-9a-f-]{36}\\.jpg$`))

  // After a restart the photo comes from Storage through a signed link.
  await page.reload()
  await openProjects(page)
  await expect(page.locator('.project img.thumb')).toHaveAttribute(
    'src',
    /\/storage\/v1\/object\/sign\/majador-projects\/.+token=/,
  )
})

test('cancelling the form throws its uploaded photos away again', async ({ page, backend, login }) => {
  await login()
  const form = await openAddForm(page)
  await form.getByLabel('Titel').fill('Ny reol')
  await addPhoto(form)
  await expect(form.locator('.photos img')).toHaveCount(1)
  expect(backend.files).toHaveLength(1)

  await form.getByRole('button', { name: 'Annuller' }).click()
  await expect.poll(() => backend.files).toEqual([])
  expect(backend.projects).toEqual([])
})

test('photos need a connection, and say so', async ({ page, backend, login }) => {
  await login()
  const form = await openAddForm(page)
  await form.getByLabel('Titel').fill('Ny reol')
  backend.offline = true
  await addPhoto(form)

  await expect(form.getByText('Ingen forbindelse. Billeder kan først tilføjes, når du er online.')).toBeVisible()
  await expect(form.locator('.photos img')).toHaveCount(0)
  // The project itself can still be saved without signal.
  await form.getByRole('button', { name: 'Tilføj', exact: true }).click()
  await expect(page.locator('.project', { hasText: 'Ny reol' })).toBeVisible()
})

test('a photo opens full screen and can be removed from the project', async ({
  page,
  backend,
  login,
}) => {
  const desk = project('Hæve-sænke-bord')
  backend.projects.push(desk)
  photo(backend, desk)
  const keep = photo(backend, desk)
  await login()
  await openProjects(page)
  const row = page.locator('.project', { hasText: 'Hæve-sænke-bord' })
  await expect(row).toContainText('2 billeder')
  await row.click()

  const form = page.getByRole('dialog', { name: 'Projekt', exact: true })
  await expect(form.locator('.photos img')).toHaveCount(2)
  await form.getByRole('button', { name: 'Vis billede 1' }).click()
  const viewer = page.getByRole('dialog', { name: 'Billede' })
  await expect(viewer.locator('img')).toBeVisible()
  await viewer.getByRole('button', { name: 'Fjern billede' }).click()
  await expect(viewer).toBeHidden()
  await expect(form.locator('.photos img')).toHaveCount(1)

  // Nothing is removed for real before "Gem".
  expect(backend.images).toHaveLength(2)
  await form.getByRole('button', { name: 'Gem' }).click()
  await expect.poll(() => backend.images.map((i) => i.id)).toEqual([keep.id])
  expect(backend.files).toEqual([keep.path])
})

test('a finished project moves to "Færdige", and can be moved back', async ({
  page,
  backend,
  login,
}) => {
  backend.projects.push(project('Mal entréen'))
  await login()
  await openProjects(page)
  await page.locator('.project', { hasText: 'Mal entréen' }).click()

  const form = page.getByRole('dialog', { name: 'Projekt', exact: true })
  await expect(form.getByText(/Tilføjet af Maja/)).toBeVisible()
  await form.getByRole('button', { name: 'Færdig', exact: true }).click()
  await form.getByRole('button', { name: 'Gem' }).click()

  await expect(page.getByText('Ingen projekter endnu')).toBeVisible()
  await expect.poll(() => backend.projects[0].done_by).toBe(THEODOR.id)
  expect(backend.projects[0].done_at).toBeTruthy()
  // Only a new project is announced, not changes to one.
  expect(backend.pushes).toEqual([])

  await page.getByRole('button', { name: 'Færdige' }).click()
  const row = page.locator('.project', { hasText: 'Mal entréen' })
  await expect(row).toContainText('Færdig ')
  await row.click()
  await form.getByRole('button', { name: 'Skal laves', exact: true }).click()
  await form.getByRole('button', { name: 'Gem' }).click()
  await expect(page.getByText('Ingen projekter er færdige endnu.')).toBeVisible()
  await expect.poll(() => backend.projects[0].done_at).toBeNull()
})

test('deleting a project takes two taps and removes its photos', async ({ page, backend, login }) => {
  const desk = project('Hæve-sænke-bord', { added_by: MAJA.id })
  backend.projects.push(desk)
  photo(backend, desk)
  await login()
  await openProjects(page)
  await page.locator('.project', { hasText: 'Hæve-sænke-bord' }).click()

  const form = page.getByRole('dialog', { name: 'Projekt', exact: true })
  await form.getByRole('button', { name: 'Slet' }).click()
  expect(backend.projects).toHaveLength(1)
  await form.getByRole('button', { name: 'Tryk igen for at slette' }).click()

  await expect(page.getByText('Ingen projekter endnu')).toBeVisible()
  await expect.poll(() => backend.projects).toEqual([])
  expect(backend.images).toEqual([])
  expect(backend.files).toEqual([])
})

test("the phone's Back button closes the photo, then the form", async ({ page, backend, login }) => {
  const desk = project('Hæve-sænke-bord')
  backend.projects.push(desk)
  photo(backend, desk)
  await login()
  await openProjects(page)
  await page.locator('.project', { hasText: 'Hæve-sænke-bord' }).click()

  const form = page.getByRole('dialog', { name: 'Projekt', exact: true })
  await form.getByRole('button', { name: 'Vis billede 1' }).click()
  const viewer = page.getByRole('dialog', { name: 'Billede' })
  await expect(viewer).toBeVisible()

  await page.goBack()
  await expect(viewer).toBeHidden()
  await expect(form).toBeVisible()
  await page.goBack()
  await expect(form).toBeHidden()
  await expect(page.locator('.project', { hasText: 'Hæve-sænke-bord' })).toBeVisible()
})

test('projects are cached and shown without signal', async ({ page, backend, login }) => {
  backend.projects.push(project('Mal entréen'))
  await login()
  await openProjects(page)
  await expect(page.locator('.project', { hasText: 'Mal entréen' })).toBeVisible()

  backend.offline = true
  await page.reload()
  await openProjects(page)
  await expect(page.locator('.project', { hasText: 'Mal entréen' })).toBeVisible()
})
