import { describe, expect, it } from 'vitest'
import { languageOf, languagesOf } from '../src/languages.ts'

describe('the language of a title', () => {
  it.each([
    ['触発線の変更', 'Japanese'],
    ['重建 kernel', 'Chinese'],
    ['커널을 다시 만들기', 'Korean'],
    ['Пересборка ядра после обновления', 'Russian'],
    ['إعادة بناء النواة بعد التحديث', 'Arabic'],
    ['چرا ساخت هسته شکست', 'Persian'],
    ['کرنل دوبارہ بنائیں', 'Urdu'],
    ['نواة', 'Arabic'],
    ['कर्नेल', 'Hindi'],
    ['สร้างเคอร์เนลใหม่', 'Thai'],
    ['בנה מחדש את הליבה', 'Hebrew'],
    ['Ξαναχτίσε τον πυρήνα', 'Greek'],
    ['কার্নেল আবার তৈরি', 'Bengali'],
    ['கர்னல்', 'Tamil'],
    ['కెర్నల్', 'Telugu'],
    ['કર્નલ', 'Gujarati'],
    ['De ce eșuează compilarea după actualizare', 'Romanian'],
    ['Miért nem sikerül a fordítás a frissítés után', 'Hungarian'],
    ['Proč se po aktualizaci nepodaří sestavení', 'Czech'],
    ['Why does the build fail after the upgrade', 'English'],
    ['Warum schlägt der Bau nach dem Update fehl', 'German'],
    ['Pourquoi la compilation échoue après la mise à jour', 'French'],
    ['Por qué falla la compilación después de actualizar', 'Spanish'],
  ])('%s', (title, language) => {
    expect(languageOf(title)).toBe(language)
    expect(languageOf(title)).toBe(language)
  })

  it('is told by its words, not by a lone letter of another script or by an address in it', () => {
    expect(languageOf('The angle θ of the second beam is wrong')).toBe('English')
    expect(languageOf('ﷺ')).toBeNull()
    expect(languageOf('http://beispiel.example/warum/schlaegt/der/bau/fehl kernel')).toBeNull()
  })

  it.each(['', '2026-12-30', 'ok', 'https://example.org/a/long/address/of/a/page', '`{}<>` 40'])(
    'is not told by %j',
    title => {
      expect(languageOf(title)).toBeNull()
    },
  )
})

describe('the languages of a history', () => {
  const limits = { share: 0.1, sessions: 2 }
  const of = (count: number, title: string) => Array.from({ length: count }, () => title)

  it('are those enough sessions are titled in, the most used first', () => {
    const titles = [...of(3, '重建内核'), ...of(20, '커널 다시 만들기'), ...of(2, 'カーネル'), null]
    expect(languagesOf(titles, limits)).toEqual(['Korean', 'Chinese'])
    expect(languagesOf(titles, { share: 0.05, sessions: 3 })).toEqual(['Korean', 'Chinese'])
    expect(languagesOf(titles, { share: 0.05, sessions: 2 })).toEqual([
      'Korean',
      'Chinese',
      'Japanese',
    ])
  })

  it('are all there are while none is used enough', () => {
    expect(languagesOf(['重建内核', 'カーネル'], limits)).toEqual(['Chinese', 'Japanese'])
    expect(languagesOf([null, '40'], limits)).toEqual([])
  })
})
