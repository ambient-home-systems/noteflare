import { describe, expect, it } from 'vitest'
import { iosShortcutUrl } from '../worker/setup'

describe('IOS_SHORTCUT_URL (BM-02)', () => {
  it('passes an iCloud Shortcuts link and ignores anything else', () => {
    expect(iosShortcutUrl('https://www.icloud.com/shortcuts/0a1b2c3d4e5f')).toBe('https://www.icloud.com/shortcuts/0a1b2c3d4e5f')
    expect(iosShortcutUrl(' https://www.icloud.com/shortcuts/abc ')).toBe('https://www.icloud.com/shortcuts/abc')
    for (const bad of [undefined, '', 'todo', 'http://www.icloud.com/shortcuts/abc', 'https://evil.example/shortcuts/abc', 'javascript:alert(1)', 'https://www.icloud.com/shortcuts/abc?x=1'])
      expect(iosShortcutUrl(bad)).toBeUndefined()
  })
})
