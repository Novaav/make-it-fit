import { describe, expect, it } from 'vitest'
import { BOARDS_KEY, loadBoards, parseBoards, restoreGame, saveBoards, snapshot, levelSignature, type Boards } from './boards'
import { isWon, loadLevels, totalWeight, type Placement } from './engine'
import { referenceSolution } from './dev/solutions'

const levels = loadLevels()
const l2 = levels.find((l) => l.id === '02')!
const solution = referenceSolution(l2, 'normal')
const memory = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }
}

describe('saved boards', () => {
  it('round-trips an arrangement through storage and restores exactly the same pack', () => {
    const storage = memory()
    saveBoards(storage, { '02': snapshot(l2, solution) })
    const loaded = loadBoards(storage)
    const game = restoreGame(l2, loaded['02'])
    expect(game.placements).toEqual(solution)
    expect(isWon(game)).toBe(true)
    expect(game.history).toEqual([]) // restoring is not undoable
  })

  it('restores a partial arrangement as partial: it is never complete just because the level was completed before', () => {
    const partial = solution.slice(0, solution.length - 1)
    const game = restoreGame(l2, snapshot(l2, partial))
    expect(game.placements).toHaveLength(partial.length)
    expect(isWon(game)).toBe(false)
  })

  it('keeps an over-the-allowance arrangement as it was (placing over the allowance is allowed)', () => {
    const over: Placement[] = [
      { itemId: 'handbag', orientation: 0, x: 0, y: 0 }, { itemId: 'flamingo', orientation: 0, x: 0, y: 3 }, { itemId: 'outfit', orientation: 0, x: 2, y: 0 },
      { itemId: 'toiletries', orientation: 0, x: 4, y: 1 }, { itemId: 'disco_ball', orientation: 0, x: 4, y: 3 }, { itemId: 'vibrator', orientation: 1, x: 3, y: 2 },
    ]
    const game = restoreGame(l2, snapshot(l2, over))
    expect(game.placements).toHaveLength(6)
    expect(totalWeight(game)).toBe(7050)
    expect(isWon(game)).toBe(false)
  })

  it.each([
    ['not JSON', '{nope'],
    ['null', 'null'],
    ['an array', '[]'],
    ['another version', JSON.stringify({ version: 2, boards: {} })],
    ['no version', JSON.stringify({ boards: {} })],
    ['boards not an object', JSON.stringify({ version: 1, boards: [] })],
  ])('rejects a corrupt or outdated save safely (%s)', (_name, raw) => {
    expect(parseBoards(raw)).toEqual({})
  })

  it('drops only the damaged level, and rejects malformed placements field by field', () => {
    const good = snapshot(l2, solution)
    const raw = JSON.stringify({
      version: 1,
      boards: {
        '02': good,
        '01': { sig: 'x', placements: [{ itemId: 'shirt', orientation: 9, x: 0, y: 0 }] },
        '03': { sig: 'x', placements: [{ itemId: 'a', orientation: 0, x: 1.5, y: 0 }] },
        '04': { sig: 'x', placements: [{ itemId: 'a', orientation: 0, x: 0, y: 0 }, { itemId: 'a', orientation: 0, x: 1, y: 1 }] },
        '05': { placements: [] },
        '06': 'oops',
      },
    })
    expect(Object.keys(parseBoards(raw))).toEqual(['02'])
  })

  it('refuses a save made for different level data (stale or edited) and an impossible arrangement', () => {
    expect(restoreGame(l2, { sig: 'old', placements: solution }).placements).toEqual([])
    const overlap: Placement[] = [
      { itemId: 'handbag', orientation: 0, x: 0, y: 0 },
      { itemId: 'outfit', orientation: 0, x: 0, y: 0 },
    ]
    expect(restoreGame(l2, snapshot(l2, overlap)).placements).toEqual([])
    const unknown: Placement[] = [{ itemId: 'heels', orientation: 0, x: 0, y: 0 }] // Level 2 used to have heels
    expect(restoreGame(l2, snapshot(l2, unknown)).placements).toEqual([])
  })

  it('changes the level fingerprint when the items change, and survives storage failures', () => {
    expect(levelSignature(l2)).not.toBe(levelSignature(levels.find((l) => l.id === '03')!))
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('full') } }
    expect(loadBoards(broken)).toEqual({})
    expect(() => saveBoards(broken, {} as Boards)).not.toThrow()
    expect(loadBoards(null)).toEqual({})
  })

  it('uses its own storage key, separate from progress', () => {
    const storage = memory()
    saveBoards(storage, {})
    expect([...storage.m.keys()]).toEqual([BOARDS_KEY])
    expect(BOARDS_KEY).not.toContain('progress')
  })
})

// What a browser that played the game BEFORE the audit batch had in localStorage for Level 2: the fingerprint string and
// item ids below were taken from the Level 2 data at commit 0782f8d. Item ids are part of the fingerprint, so renaming or
// re-ordering any of them would silently discard every player's saved Level 2 arrangement.
const ORIGINAL_L2_SIG =
  '6x5/6500/20/25:handbag?6@2250:0.1,0.2,1.0,1.1,1.2,2.1,2.2|outfit?2@900:0.0,1.0,1.1,2.0|toiletries?1@1000:0.0,0.1,1.0,1.1|flamingo?5@1000:0.0,0.1,1.0,1.1,2.0,2.1|vibrator?3@400:0.0,1.0,2.0|frame?3@1000:0.0,0.1,0.2,1.0,1.1,1.2|boa?3@300:0.0,1.0,2.0,3.0|ringlight?2@800:0.0,1.0,1.1,1.2,2.0|disco_ball?4@1500:0.0,0.1,1.0,1.1|dvds?6@1500:0.0,0.1,0.2,1.0,1.1'

describe('saved boards from before the item renames', () => {
  it('keeps the exact fingerprint and the original item ids (vibrator, dvds) for Level 2', () => {
    expect(levelSignature(l2)).toBe(ORIGINAL_L2_SIG)
    expect(l2.items.map((i) => i.id)).toEqual(['handbag', 'outfit', 'toiletries', 'flamingo', 'vibrator', 'frame', 'boa', 'ringlight', 'disco_ball', 'dvds'])
  })

  it('still loads and replays a Level 2 perfect pack saved under the original ids and fingerprint', () => {
    const stored = JSON.stringify({
      version: 1,
      boards: {
        '02': {
          sig: ORIGINAL_L2_SIG,
          placements: [
            { itemId: 'handbag', orientation: 0, x: 0, y: 0 },
            { itemId: 'flamingo', orientation: 0, x: 0, y: 3 },
            { itemId: 'dvds', orientation: 0, x: 3, y: 1 },
            { itemId: 'outfit', orientation: 2, x: 3, y: 3 },
            { itemId: 'boa', orientation: 0, x: 2, y: 0 },
            { itemId: 'vibrator', orientation: 1, x: 5, y: 1 },
          ],
        },
      },
    })
    const storage = memory()
    storage.m.set(BOARDS_KEY, stored)
    const game = restoreGame(l2, loadBoards(storage)['02'])
    expect(game.placements).toHaveLength(6)
    expect(isWon(game)).toBe(true)
  })
})
