import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PATH } from './config'
import { Notified } from './notified'

describe('Notified', () => {
  let directory: string
  const originalPath = PATH.notified
  const urls = ['https://example.com/first', 'https://example.com/second']

  beforeEach(() => {
    directory = fs.mkdtempSync(
      path.join(os.tmpdir(), 'watch-quicpay-notified-')
    )
    PATH.notified = path.join(directory, 'notified.json')
  })

  afterEach(() => {
    jest.restoreAllMocks()
    PATH.notified = originalPath
    fs.rmSync(directory, { recursive: true, force: true })
  })

  test('stores the complete initial baseline without leaving a temporary file', () => {
    const referencePath = path.join(directory, 'default-mode')
    fs.writeFileSync(referencePath, '')
    const defaultMode = fs.statSync(referencePath).mode & 0o777
    fs.rmSync(referencePath)

    expect(Notified.isFirst()).toBe(true)
    Notified.initialize(urls)

    expect(Notified.isFirst()).toBe(false)
    expect(Notified.isNotified(urls[0])).toBe(true)
    expect(Notified.isNotified(urls[1])).toBe(true)
    expect(fs.statSync(PATH.notified).mode & 0o777).toBe(defaultMode)
    expect(fs.readdirSync(directory)).toEqual(['notified.json'])
  })

  test('records an empty initial baseline and refuses to overwrite it', () => {
    Notified.initialize([])
    expect(Notified.isFirst()).toBe(false)
    expect(fs.readFileSync(PATH.notified, 'utf8')).toBe('[]')
    expect(() => {
      Notified.initialize(urls)
    }).toThrow('already exists')
    expect(fs.readFileSync(PATH.notified, 'utf8')).toBe('[]')
  })

  test('keeps existing URLs when recording a successful notification', () => {
    fs.writeFileSync(PATH.notified, JSON.stringify([urls[0]]))
    Notified.addNotified(urls[1])
    expect(JSON.parse(fs.readFileSync(PATH.notified, 'utf8'))).toEqual(urls)
    expect(fs.readdirSync(directory)).toEqual(['notified.json'])
  })

  test.each([0o640, 0o664])(
    'preserves existing file permissions: %s',
    (mode) => {
      fs.writeFileSync(PATH.notified, JSON.stringify([urls[0]]))
      fs.chmodSync(PATH.notified, mode)
      Notified.addNotified(urls[1])
      expect(fs.statSync(PATH.notified).mode & 0o777).toBe(mode)
      expect(JSON.parse(fs.readFileSync(PATH.notified, 'utf8'))).toEqual(urls)
    }
  )

  test('atomically updates a symbolic link target and preserves the link', () => {
    const persistentDirectory = path.join(directory, 'persistent')
    fs.mkdirSync(persistentDirectory)
    const targetPath = path.join(persistentDirectory, 'notified.json')
    fs.writeFileSync(targetPath, JSON.stringify([urls[0]]))
    fs.symlinkSync(path.relative(directory, targetPath), PATH.notified)

    Notified.addNotified(urls[1])

    expect(fs.lstatSync(PATH.notified).isSymbolicLink()).toBe(true)
    expect(JSON.parse(fs.readFileSync(targetPath, 'utf8'))).toEqual(urls)
    expect(Notified.isNotified(urls[1])).toBe(true)
    expect(fs.readdirSync(persistentDirectory)).toEqual(['notified.json'])
  })

  test('does not replace a dangling symbolic link during initialization', () => {
    fs.symlinkSync('missing.json', PATH.notified)
    expect(() => {
      Notified.initialize(urls)
    }).toThrow()
    expect(fs.lstatSync(PATH.notified).isSymbolicLink()).toBe(true)
    expect(fs.readlinkSync(PATH.notified)).toBe('missing.json')
    expect(fs.readdirSync(directory)).toEqual(['notified.json'])
  })

  test('commits the whole initial baseline with a single rename', () => {
    const rename = jest.spyOn(fs, 'renameSync')

    Notified.initialize(urls)

    expect(rename).toHaveBeenCalledTimes(1)
    expect(rename.mock.calls[0][1]).toBe(PATH.notified)
    expect(JSON.parse(fs.readFileSync(PATH.notified, 'utf8'))).toEqual(urls)
  })

  test.each([false, true])(
    'preserves committed state and leaves no temporary file when the rename fails (existing: %s)',
    (existing) => {
      if (existing) fs.writeFileSync(PATH.notified, JSON.stringify([urls[0]]))
      jest.spyOn(fs, 'renameSync').mockImplementation(() => {
        throw Object.assign(new Error('rename failed'), { code: 'EIO' })
      })

      expect(() => {
        if (existing) Notified.addNotified(urls[1])
        else Notified.initialize(urls)
      }).toThrow('rename failed')

      jest.restoreAllMocks()
      if (existing) {
        expect(JSON.parse(fs.readFileSync(PATH.notified, 'utf8'))).toEqual([
          urls[0],
        ])
      } else {
        expect(Notified.isFirst()).toBe(true)
      }
      expect(fs.readdirSync(directory)).toEqual(
        existing ? ['notified.json'] : []
      )
    }
  )

  const testUnlessRoot = process.getuid?.() === 0 ? test.skip : test

  testUnlessRoot.each([false, true])(
    'preserves committed state and leaves no temporary file when the write fails (existing: %s)',
    (existing) => {
      if (existing) fs.writeFileSync(PATH.notified, JSON.stringify([urls[0]]))
      fs.chmodSync(directory, 0o500)

      try {
        expect(() => {
          if (existing) Notified.addNotified(urls[1])
          else Notified.initialize(urls)
        }).toThrow('EACCES')
      } finally {
        fs.chmodSync(directory, 0o700)
      }
      if (existing) {
        expect(fs.readFileSync(PATH.notified, 'utf8')).toBe(
          JSON.stringify([urls[0]])
        )
      } else {
        expect(Notified.isFirst()).toBe(true)
      }
      expect(fs.readdirSync(directory)).toEqual(
        existing ? ['notified.json'] : []
      )
    }
  )

  test.each(['["truncated', '{}', 'null', '[1]', '["valid",null]'])(
    'rejects invalid state without changing it: %s',
    (content) => {
      fs.writeFileSync(PATH.notified, content)
      expect(() => Notified.isFirst()).toThrow()
      expect(() => Notified.isNotified(urls[0])).toThrow()
      expect(() => {
        Notified.addNotified(urls[0])
      }).toThrow()
      expect(() => {
        Notified.initialize(urls)
      }).toThrow()
      expect(fs.readFileSync(PATH.notified, 'utf8')).toBe(content)
      expect(fs.readdirSync(directory)).toEqual(['notified.json'])
    }
  )

  test('propagates read errors rather than treating them as a missing baseline', () => {
    jest.spyOn(fs, 'readFileSync').mockImplementation(() => {
      throw Object.assign(new Error('Access denied'), { code: 'EACCES' })
    })
    expect(() => Notified.isFirst()).toThrow('Access denied')
    expect(() => {
      Notified.initialize(urls)
    }).toThrow('Access denied')
    expect(fs.readdirSync(directory)).toEqual([])
  })
})
