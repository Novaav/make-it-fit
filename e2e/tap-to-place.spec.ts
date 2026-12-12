import { expect, test, type Page } from '@playwright/test'
import { board, boardGeometry, dragItem, piece } from './helpers'
import { LEVEL1 } from './solutions'

// A single-pointer alternative to dragging (WCAG 2.2 SC 2.5.7): tap or click an item to select it, then tap or click
// the suitcase to put it there. Touch is emulated by Chrome; the same pointer events come from a mouse click.

const INTRO = 'make-it-fit:intro:v1'

async function fresh(page: Page) {
  await page.goto('/')
  await page.evaluate(([i]) => {
    localStorage.clear()
    localStorage.setItem(i, JSON.stringify({ version: 1, seen: { '01': true } }))
  }, [INTRO])
  await page.reload()
}

/** A page point that puts the item's top-left cell at (col,row), the same maths a drag uses, nudged a quarter cell off the exact cell boundary so the tap lands inside one cell. */
async function pointFor(page: Page, id: string, col: number, row: number) {
  await board(page).scrollIntoViewIfNeeded()
  const { box, cell } = await boardGeometry(page)
  const p = (await piece(page, id).boundingBox())!
  return { x: box.x + (col + p.width / cell / 2 + 0.25) * cell, y: box.y + (row + p.height / cell / 2 + 0.25) * cell }
}

for (const kind of ['touch', 'mouse'] as const) {
  test.describe(`${kind}: select, then tap the suitcase`, () => {
    test.use({ hasTouch: kind === 'touch', viewport: { width: 430, height: 1100 } })

    const tapPiece = (page: Page, id: string) => (kind === 'touch' ? piece(page, id).tap() : piece(page, id).click())
    const tapPoint = async (page: Page, pt: { x: number; y: number }) => {
      if (kind === 'touch') await page.touchscreen.tap(pt.x, pt.y)
      else await page.mouse.click(pt.x, pt.y)
    }
    const tapItemTo = async (page: Page, id: string, col: number, row: number) => {
      await piece(page, id).scrollIntoViewIfNeeded()
      await tapPiece(page, id)
      await tapPoint(page, await pointFor(page, id, col, row))
    }
    const packed = (_id: string, col: number, row: number) => new RegExp(`packed at column ${col + 1}, row ${row + 1}`)

    test('one tap on an item and one tap on the suitcase pack it, with no dragging', async ({ page }) => {
      await fresh(page)
      await tapItemTo(page, 'shoes', 1, 0)
      await expect(piece(page, 'shoes')).toHaveAttribute('aria-label', packed('shoes', 1, 0))
      await expect(page.locator('.status')).toContainText('Sneakers packed at column 2, row 1.')
    })

    test('a tap where the item does not fit says why and keeps it selected; the next tap can still place it', async ({ page }) => {
      await fresh(page)
      await tapItemTo(page, 'shoes', 1, 0)
      await piece(page, 'shirt').scrollIntoViewIfNeeded()
      await tapPiece(page, 'shirt')
      const { box, cell } = await boardGeometry(page)
      await tapPoint(page, { x: box.x + box.width - cell / 2, y: box.y + box.height - cell / 2 }) // the bottom-right cell: the shirt would stick out
      await expect(page.locator('.status')).toContainText("doesn't fit there")
      await expect(piece(page, 'shirt')).toHaveAttribute('aria-label', /not packed/)
      await tapPoint(page, await pointFor(page, 'shirt', 1, 2))
      await expect(piece(page, 'shirt')).toHaveAttribute('aria-label', packed('shirt', 1, 2))
    })

    test('a packed item can be moved the same way: tap it, then tap its new spot', async ({ page }) => {
      await fresh(page)
      await tapItemTo(page, 'shoes', 1, 0)
      await tapItemTo(page, 'shoes', 1, 3)
      await expect(piece(page, 'shoes')).toHaveAttribute('aria-label', packed('shoes', 1, 3))
    })

    test('Level 1 can be won with taps alone (Rotate button for the turned item)', async ({ page }) => {
      await fresh(page)
      for (const step of LEVEL1) {
        await piece(page, step.id).scrollIntoViewIfNeeded()
        await tapPiece(page, step.id)
        for (let i = 0; i < step.rotations; i++) await page.locator('.toolbar').getByRole('button', { name: 'Rotate', exact: true }).click()
        await tapPoint(page, await pointFor(page, step.id, step.col, step.row))
        await expect(piece(page, step.id)).toHaveAttribute('aria-label', packed(step.id, step.col, step.row))
      }
      await expect(page.getByRole('dialog').getByRole('heading', { name: 'Packed!' })).toBeVisible()
    })

    test('a stray tap on the empty suitcase does nothing, even right after an item was dragged in', async ({ page }) => {
      await fresh(page)
      await tapPoint(page, await pointFor(page, 'shoes', 3, 4))
      await expect(page.locator('.piece.on-board')).toHaveCount(0)
      await dragItem(page, 'shoes', 1, 0)
      await expect(piece(page, 'shoes')).toHaveAttribute('aria-label', packed('shoes', 1, 0))
      await tapPoint(page, await pointFor(page, 'shoes', 3, 4)) // the dragged item is still highlighted, but a drag does not arm tap-to-place
      await expect(piece(page, 'shoes')).toHaveAttribute('aria-label', packed('shoes', 1, 0))
    })
  })
}

// The tap lifecycle under awkward input. Pointer events are dispatched by hand so each pointer id is exact: a second
// finger (isPrimary false), a cancelled press, a press that wanders and comes back, and a window that loses focus.
test.describe('tap-to-place pointer lifecycle', () => {
  test.use({ hasTouch: true, viewport: { width: 430, height: 1100 } })

  type Kind = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel'
  const fire = (page: Page, type: Kind, id: number, primary: boolean, pt: { x: number; y: number }) =>
    page.evaluate(
      ([t, pid, isPrimary, x, y]) => {
        const el = document.elementFromPoint(x as number, y as number) ?? document.body
        el.dispatchEvent(new PointerEvent(t as string, { bubbles: true, cancelable: true, pointerId: pid as number, isPrimary: isPrimary as boolean, pointerType: 'touch', clientX: x as number, clientY: y as number, button: 0 }))
      },
      [type, id, primary, pt.x, pt.y] as const,
    )
  const selectShoes = async (page: Page) => {
    await fresh(page)
    await piece(page, 'shoes').scrollIntoViewIfNeeded()
    await piece(page, 'shoes').tap() // a real tap: shoes selected and armed
    await expect(page.locator('.status')).toContainText('Sneakers selected')
    return pointFor(page, 'shoes', 1, 0)
  }
  const stillInTray = (page: Page) => expect(piece(page, 'shoes')).toHaveAttribute('aria-label', /not packed/)

  test('a tap by a second finger (not the primary pointer) never places the selected item', async ({ page }) => {
    const pt = await selectShoes(page)
    await fire(page, 'pointerdown', 2, false, pt)
    await fire(page, 'pointerup', 2, false, pt)
    await stillInTray(page)
    await fire(page, 'pointerdown', 1, true, pt) // the real finger still works afterwards
    await fire(page, 'pointerup', 1, true, pt)
    await expect(piece(page, 'shoes')).toHaveAttribute('aria-label', /packed at column 2, row 1/)
  })

  test('a second finger joining a press cancels it: no tap, no placement, and the selection is unchanged', async ({ page }) => {
    const pt = await selectShoes(page)
    await fire(page, 'pointerdown', 1, true, pt)
    await fire(page, 'pointerdown', 2, false, { x: pt.x + 60, y: pt.y })
    await fire(page, 'pointerup', 2, false, { x: pt.x + 60, y: pt.y })
    await fire(page, 'pointerup', 1, true, pt)
    await stillInTray(page)
    await expect(piece(page, 'shoes')).toHaveClass(/selected/)
  })

  test('a second finger lifting on an item does not select or deselect it', async ({ page }) => {
    await selectShoes(page)
    const shirt = (await piece(page, 'shirt').boundingBox())!
    const on = { x: shirt.x + shirt.width / 2, y: shirt.y + shirt.height / 2 }
    await fire(page, 'pointerdown', 2, false, on)
    await fire(page, 'pointerup', 2, false, on)
    await expect(piece(page, 'shirt')).not.toHaveClass(/selected/)
    await expect(piece(page, 'shoes')).toHaveClass(/selected/)
  })

  test('a cancelled press changes nothing: not a tap on the board, not a selection of an item', async ({ page }) => {
    const pt = await selectShoes(page)
    await fire(page, 'pointerdown', 1, true, pt)
    await fire(page, 'pointercancel', 1, true, pt)
    await fire(page, 'pointerup', 1, true, pt)
    await stillInTray(page)
    const jeans = (await piece(page, 'jeans').boundingBox())!
    const on = { x: jeans.x + jeans.width / 2, y: jeans.y + jeans.height / 2 }
    await fire(page, 'pointerdown', 1, true, on)
    await fire(page, 'pointercancel', 1, true, on)
    await fire(page, 'pointerup', 1, true, on)
    await expect(piece(page, 'jeans')).not.toHaveClass(/selected/)
    await expect(piece(page, 'shoes')).toHaveClass(/selected/)
  })

  test('a press that travels past the threshold is a drag, never a tap, even if it returns to where it started; tiny jitter is still a tap', async ({ page }) => {
    const pt = await selectShoes(page)
    await fire(page, 'pointerdown', 1, true, pt)
    await fire(page, 'pointermove', 1, true, { x: pt.x + 40, y: pt.y + 30 })
    await fire(page, 'pointermove', 1, true, { x: pt.x + 1, y: pt.y })
    await fire(page, 'pointerup', 1, true, { x: pt.x + 1, y: pt.y })
    await stillInTray(page)
    await fire(page, 'pointerdown', 1, true, pt)
    await fire(page, 'pointermove', 1, true, { x: pt.x + 3, y: pt.y + 2 })
    await fire(page, 'pointerup', 1, true, { x: pt.x + 3, y: pt.y + 2 })
    await expect(piece(page, 'shoes')).toHaveAttribute('aria-label', /packed at column 2, row 1/)
  })

  test('the window losing focus mid-press cancels it', async ({ page }) => {
    const pt = await selectShoes(page)
    await fire(page, 'pointerdown', 1, true, pt)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await fire(page, 'pointerup', 1, true, pt)
    await stillInTray(page)
  })

  test('a selection does not outlive Remove: nothing is armed afterwards, and tapping the board places nothing', async ({ page }) => {
    const pt = await selectShoes(page)
    await page.touchscreen.tap(pt.x, pt.y)
    await expect(piece(page, 'shoes')).toHaveAttribute('aria-label', /packed at column 2, row 1/)
    await piece(page, 'shoes').tap() // select the packed item (armed)
    await page.locator('.toolbar').getByRole('button', { name: 'Remove', exact: true }).click()
    await stillInTray(page)
    await board(page).scrollIntoViewIfNeeded()
    const again = await pointFor(page, 'shoes', 1, 3)
    await page.touchscreen.tap(again.x, again.y)
    await stillInTray(page)
  })
})
