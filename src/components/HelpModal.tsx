import React, { useEffect, useState } from 'react';
import {
  AMP_MODELS,
  ARP_STYLES,
  CAB_MODELS,
  CHORD_TYPES,
  MELODIC_INSTRUMENTS,
  PICKUP_POSITIONS,
  STRUM_STYLES,
  VOICE_ARCHETYPES,
} from '../engine/dsl';
import { SCALE_DEFS } from '../engine/scales';
import { I18N, Lang } from '../i18n';

interface HelpModalProps {
  lang: Lang;
  onClose: () => void;
}

type HelpTab = 'all' | 'keys' | 'instruments' | 'sequences' | 'fx' | 'structure';

const TAB_IDS: HelpTab[] = ['all', 'keys', 'instruments', 'sequences', 'fx', 'structure'];

export const HelpModal: React.FC<HelpModalProps> = ({ lang, onClose }) => {
  const [tab, setTab] = useState<HelpTab>('all');
  const t = I18N[lang];
  const h = t.helpUi;
  const d = t.drumSampleNames;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const show = (section: Exclude<HelpTab, 'all'>) => tab === 'all' || tab === section;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[90vh] flex flex-col bg-[#050b07] border border-[#3dff7a] text-[12px] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#193d25] px-3 sm:px-4 py-2 bg-[#040906]">
          <span className="text-[#3dff7a] font-bold text-[11px] sm:text-[12px] truncate">{t.helpTitle}</span>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1 sm:py-0.5 border border-[#255c38] text-[#8be9a8] hover:bg-[#3dff7a] hover:text-black cursor-pointer shrink-0"
          >
            {t.helpClose}
          </button>
        </div>

        <div className="flex flex-nowrap sm:flex-wrap overflow-x-auto no-scrollbar gap-1 border-b border-[#193d25] px-3 sm:px-4 py-2 bg-[#060d08]">
          {TAB_IDS.map((tabId) => (
            <button
              key={tabId}
              type="button"
              onClick={() => setTab(tabId)}
              className={`px-2.5 py-1 sm:py-0.5 text-[11px] border cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                tab === tabId
                  ? 'border-[#3dff7a] bg-[#3dff7a] text-black font-bold'
                  : 'border-[#1d4a2d] text-[#8be9a8] hover:border-[#3dff7a] hover:text-[#3dff7a]'
              }`}
            >
              {t.helpTabs[tabId]}
            </button>
          ))}
        </div>

        <div className="overflow-y-auto p-3 sm:p-4 space-y-3">
          {show('keys') && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="border border-[#193d25] p-3 space-y-1.5 bg-[#060d08]">
                <div className="text-[#ffb454] font-bold">{h.kbdHeading}</div>
                <ul className="space-y-1 text-[11px] text-[#c5d6c9]">
                  <li><span className="text-[#3dff7a]">Ctrl+Enter</span> — {h.kbdRun}</li>
                  <li><span className="text-[#3dff7a]">Ctrl+Space</span> / <span className="text-[#3dff7a]">.</span> — {h.kbdAc}</li>
                  <li>
                    <span className="text-[#3dff7a]">F2 / Ctrl+E / Alt+↓</span> — {h.kbdWidget} (
                    <code className="text-[#8be9fd]">slider</code>, <code className="text-[#8be9fd]">scale</code>,{' '}
                    <code className="text-[#8be9fd]">strum</code>, <code className="text-[#8be9fd]">arp</code>,{' '}
                    <code className="text-[#8be9fd]">gallop</code>, <code className="text-[#8be9fd]">seq</code>,{' '}
                    <code className="text-[#8be9fd]">.i</code>, <code className="text-[#8be9fd]">.amp</code>,{' '}
                    <code className="text-[#8be9fd]">.drive()</code>)
                  </li>
                  <li><span className="text-[#3dff7a]">Alt+← / Alt+→</span> — {h.kbdNudge}</li>
                  <li><span className="text-[#3dff7a]">Shift+Alt+← / →</span> — {h.kbdFine}</li>
                  <li>
                    <span className="text-[#3dff7a]">Alt+M / Ctrl+/</span> — {h.kbdMute} (<code className="text-[#ffb454]">_$</code>)
                  </li>
                  <li><span className="text-[#3dff7a]">[🎹 JAM]</span> — {h.kbdJam}</li>
                  <li><span className="text-[#3dff7a]">Esc</span> — {h.kbdEsc}</li>
                </ul>
              </div>

              <div className="border border-[#193d25] p-3 space-y-1.5 bg-[#060d08]">
                <div className="text-[#ffb454] font-bold">{h.transportHeading}</div>
                <ul className="space-y-1 text-[11px] text-[#c5d6c9]">
                  <li><span className="text-[#8be9fd]">{t.pauseLabel} + Scrub</span> — {h.transportPause}</li>
                  <li><span className="text-[#8be9fd]">[S] + [↻]</span> — {h.transportSolo}</li>
                  <li><span className="text-[#8be9fd]">{t.wavLabel}</span> — {h.transportWav}</li>
                  <li><span className="text-[#ff7777]">{t.recLabel}</span> — {h.transportRec}</li>
                  <li><span className="text-[#8be9fd]">{t.volLabel} + PEAK / CLIP</span> — {h.transportVol}</li>
                  <li><span className="text-[#8be9fd]">._param(...) / [._]</span> — {h.transportHide}</li>
                  <li><span className="text-[#8be9fd]">{t.bufLabel} 5s</span> — {h.transportBuf}</li>
                </ul>
              </div>
            </div>
          )}

          {show('instruments') && (
            <div className="border border-[#193d25] p-3 space-y-2.5 bg-[#060d08]">
              <div className="text-[#ffb454] font-bold">
                {h.instHeading(MELODIC_INSTRUMENTS.length)}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 text-[11px]">
                {MELODIC_INSTRUMENTS.map((inst) => (
                  <div key={inst} className="border border-[#122b1b] px-2 py-1 bg-[#050b07]">
                    <span className="text-[#3dff7a] font-bold">.i(&quot;{inst}&quot;)</span>
                    <div className="text-[#a8c2b0] text-[10px] leading-snug">
                      {t.helpInstrumentNotes[inst] ?? ''}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1 text-[11px] text-[#c5d6c9]">
                <div className="border border-[#122b1b] p-2 bg-[#050b07] space-y-1">
                  <div className="text-[#8be9fd] font-bold">{h.guitarRigHeading}</div>
                  <div><span className="text-[#8be9a8]">Amps (.amp):</span> {AMP_MODELS.join(', ')}</div>
                  <div><span className="text-[#8be9a8]">Cabs (.cab):</span> {CAB_MODELS.join(', ')}</div>
                  <div><span className="text-[#8be9a8]">Pickups (.pickup):</span> {PICKUP_POSITIONS.join(', ')}</div>
                  <div>
                    <span className="text-[#8be9a8]">{h.pedalsLabel}</span>{' '}
                    screamer/ts(0..1), pm(0..1), drive(0..1), comp(0..1), chorus(0..1), flanger(0..1), phaser(0..1), wah(0..12 Hz), tremolo(0..16 Hz), octaver(0..1)
                  </div>
                  <div>
                    <span className="text-[#8be9a8]">Strumming D/U:</span>{' '}
                    {h.strumDescPre} <code className="text-[#3dff7a]">D</code> ({h.strumDownDesc}) {h.strumOrWord}{' '}
                    <code className="text-[#ffb454]">U</code> ({h.strumUpDesc}) · <code className="text-[#3dff7a]">note(&quot;e2D e2U a2D e3U&quot;)</code>, {h.strumSpreadDesc}{' '}
                    <code className="text-[#3dff7a]">.spread(0..1)</code>
                  </div>
                  <div>
                    <span className="text-[#8be9a8]">{h.articLabel}</span>{' '}
                    <code className="text-[#3dff7a]">14b</code> / <code className="text-[#3dff7a]">14b2</code> bend ·{' '}
                    <code className="text-[#3dff7a]">12/14</code> slide · <code className="text-[#3dff7a]">14v</code> vibrato ·{' '}
                    <code className="text-[#3dff7a]">14h</code>/<code className="text-[#3dff7a]">14p</code> legato ({h.egWord}{' '}
                    <code className="text-[#ffb454]">&quot;12/14 14b2v 12h&quot;</code>)
                  </div>
                </div>
                <div className="border border-[#122b1b] p-2 bg-[#050b07] space-y-1">
                  <div className="text-[#8be9fd] font-bold">{h.drumsHeading}</div>
                  <div>
                    <span className="text-[#8be9a8]">{h.drumsKickSnareLabel}</span>{' '}
                    <code className="text-[#3dff7a]">bd</code> {d.bd} · <code className="text-[#3dff7a]">bk</code> {d.bk} ·{' '}
                    <code className="text-[#3dff7a]">sd</code> {d.sd} · <code className="text-[#3dff7a]">cp</code> {d.cp} ·{' '}
                    <code className="text-[#3dff7a]">rim</code> {d.rim}
                  </div>
                  <div>
                    <span className="text-[#8be9a8]">{h.drumsCymTomsLabel}</span>{' '}
                    <code className="text-[#3dff7a]">hh</code> {d.hh} · <code className="text-[#3dff7a]">oh</code> {d.oh} ·{' '}
                    <code className="text-[#3dff7a]">sh</code> {d.sh} · <code className="text-[#3dff7a]">cb</code> {d.cb} ·{' '}
                    <code className="text-[#3dff7a]">cr</code> {d.cr} · <code className="text-[#3dff7a]">rd</code> {d.rd} ·{' '}
                    <code className="text-[#3dff7a]">ch</code> {d.ch} · <code className="text-[#3dff7a]">t1 t2 t3</code> {d.toms}
                  </div>
                  <div>
                    <span className="text-[#8be9a8]">{h.drumsFxLabel}</span>{' '}
                    <code className="text-[#3dff7a]">im</code> {d.im} · <code className="text-[#3dff7a]">rs</code> {d.rs}
                  </div>
                </div>
              </div>

              <div className="border border-[#122b1b] p-2 bg-[#050b07] space-y-1 text-[11px] text-[#c5d6c9]">
                <div className="text-[#8be9fd] font-bold">{h.vocalHeading}</div>
                <div>
                  <span className="text-[#8be9a8]">{h.vocalSyllablesLabel}</span>{' '}
                  <code className="text-[#ffb454]">deg(&quot;0&#123;maɪ&#125; 2&#123;kæt&#125; 4&#123;sɪŋz&#125;&quot;).scale(&quot;A&quot;, &quot;minor&quot;).i(&quot;vocal&quot;)</code>{' '}
                  {h.vocalOrSeparate} <code className="text-[#3dff7a]">.ipa(&quot;maɪ kæt sɪŋz&quot;)</code>.
                </div>
                <div>
                  <span className="text-[#8be9a8]">{h.vocalVoicesLabel}</span>{' '}
                  <code className="text-[#ffb454]">TENOR SOPRANO ALTO MEZZO BARITONE FALSETTO CHILD CHOIR ROBOT WHISPER</code>{' '}
                  ({h.vocalOrStrings} <code className="text-[#3dff7a]">{VOICE_ARCHETYPES.join(', ')}</code>)
                </div>
                <div>
                  <span className="text-[#8be9a8]">{h.vocalParamsLabel}</span>{' '}
                  <code className="text-[#3dff7a]">formant, tense, breath, nasal, warmth, brightness, focus, ring, chest, growl, voiced, vib, vibRate, vibDelay, scoop, scoopTime, humanize, unison, detune, width, artic, consonants, attack, release</code>
                </div>
                <div className="text-[#a8c2b0] text-[10px]">{h.vocalIpaNote}</div>
              </div>
            </div>
          )}

          {show('sequences') && (
            <div className="border border-[#193d25] p-3 space-y-2 bg-[#060d08]">
              <div className="text-[#ffb454] font-bold">{h.seqHeading}</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px] text-[#c5d6c9]">
                <div className="border border-[#122b1b] p-2 bg-[#050b07] space-y-1">
                  <div>
                    <span className="text-[#8be9fd] font-bold">arp(notes, style?, reps?)</span> {h.orWord}{' '}
                    <span className="text-[#8be9fd] font-bold">.arp(style)</span>
                  </div>
                  <div className="text-[#a8c2b0]">
                    {h.arpDescA} <code className="text-[#3dff7a]">deg(arp(&quot;0 5 6 4&quot;, &quot;trance&quot;)).scale(&quot;A&quot;, &quot;minor&quot;)</code> {h.arpDescB}{' '}
                    <code className="text-[#3dff7a]">.arp(&quot;updown&quot;)</code>.
                  </div>
                  <div>
                    <span className="text-[#8be9a8]">{h.stylesLabel}</span> {ARP_STYLES.join(', ')} ({h.arpOrOffsets}{' '}
                    <code className="text-[#ffb454]">[0, 4, 7]</code>)
                  </div>
                  <div className="pt-1">
                    <span className="text-[#8be9fd] font-bold">chord / c(&quot;&lt;Am F C G&gt;&quot;)</span> {h.andWord}{' '}
                    <span className="text-[#8be9fd] font-bold">.chord(type | &quot;maj min [sus2 maj]&quot;)</span>
                  </div>
                  <div><span className="text-[#8be9a8]">{h.chordsLabel}</span> {CHORD_TYPES.join(', ')} · <code className="text-[#ffb454]">c(&quot;&lt;Am Dm G C&gt;&quot;)</code></div>
                </div>
                <div className="border border-[#122b1b] p-2 bg-[#050b07] space-y-1">
                  <div>
                    <span className="text-[#8be9fd] font-bold">strum(pat, style?)</span> / <span className="text-[#8be9fd] font-bold">.strum(style | map)</span> — {h.strumFnDesc}
                  </div>
                  <div className="text-[#a8c2b0]">
                    {h.strumFnExamplePre} <code className="text-[#3dff7a]">chord(&quot;&lt;Am Dm G C&gt;&quot;).strum(&quot;island&quot;)</code> /{' '}
                    <code className="text-[#3dff7a]">deg(strum(&quot;&lt;0 4 5 3&gt;&quot;, &quot;island&quot;)).scale(&quot;A&quot;, &quot;minor&quot;).chord(&quot;guitar&quot;)</code>{' '}
                    {h.strumFnExampleMid} <code className="text-[#ffb454]">&quot;D ~ D U ~ U D U&quot;</code>.
                  </div>
                  <div><span className="text-[#8be9a8]">{h.stylesLabel}</span> {STRUM_STYLES.join(', ')}</div>
                  <div className="pt-1">
                    <span className="text-[#8be9fd] font-bold">gallop(notes, style?) / chug(notes, style?)</span>
                  </div>
                  <div className="text-[#a8c2b0]">
                    {h.gallopFnDesc} <code className="text-[#3dff7a]">note(gallop(&quot;e2 c3 d3&quot;, &quot;maiden&quot;))</code>.
                  </div>
                  <div>
                    <span className="text-[#8be9a8]">{h.stylesLabel}</span> maiden, reverse, thrash, sync, chug, djent, breakdown, half, offbass, triplet, drive8, drive16, pedal
                  </div>
                  <div className="pt-1">
                    <span className="text-[#8be9fd] font-bold">seq(&quot;name&quot;)</span> — {h.seqFnDesc}
                  </div>
                  <div className="text-[#a8c2b0]">
                    trance_arp, uplift_lead, piano_ballad, alberti_piano, maiden_gallop, djent_chug, offbeat_bass, neoclassic_solo, acid_303, orchestral_pad, double_kick, blastbeat, trance_drums, metal_drums
                  </div>
                </div>
              </div>
            </div>
          )}

          {show('fx') && (
            <div className="border border-[#193d25] p-3 space-y-2 bg-[#060d08]">
              <div className="text-[#ffb454] font-bold">{h.fxHeading}</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px] text-[#c5d6c9]">
                <div className="border border-[#122b1b] p-2 bg-[#050b07] space-y-1">
                  <div className="text-[#8be9fd] font-bold">{h.panHeading}</div>
                  <div>
                    <span className="text-[#8be9a8]">{h.panChannelsLabel}</span>{' '}
                    <code className="text-[#3dff7a]">0</code> / <code className="text-[#3dff7a]">&quot;left&quot;</code> /{' '}
                    <code className="text-[#3dff7a]">&quot;l&quot;</code> ({h.panLeft}) · <code className="text-[#3dff7a]">0.5</code> /{' '}
                    <code className="text-[#3dff7a]">&quot;center&quot;</code> / <code className="text-[#3dff7a]">&quot;c&quot;</code> ({h.panCenter}) ·{' '}
                    <code className="text-[#3dff7a]">1</code> / <code className="text-[#3dff7a]">&quot;right&quot;</code> /{' '}
                    <code className="text-[#3dff7a]">&quot;r&quot;</code> ({h.panRight})
                  </div>
                  <div>
                    <span className="text-[#8be9a8]">{h.panMotionLabel}</span>{' '}
                    <code className="text-[#3dff7a]">pingpong(a, b)</code> · <code className="text-[#3dff7a]">wave(hz, min, max)</code> ·{' '}
                    <code className="text-[#3dff7a]">sweep(min, max, steps)</code> · <code className="text-[#3dff7a]">rand(min, max)</code>
                  </div>
                  <div>
                    <span className="text-[#8be9a8]">{h.panPatternsLabel}</span>{' '}
                    <code className="text-[#ffb454]">&quot;left right&quot;</code> {h.orWord} <code className="text-[#ffb454]">(i, ph, bar, sec) =&gt; ...</code>
                  </div>
                </div>
                <div className="border border-[#122b1b] p-2 bg-[#050b07] space-y-1">
                  <div className="text-[#8be9fd] font-bold">{h.filtersHeading}</div>
                  <div>
                    <span className="text-[#8be9a8]">{h.filtersLabel}</span>{' '}
                    <code className="text-[#3dff7a]">.lpf(40..18000)</code> · <code className="text-[#3dff7a]">.hpf(20..6000)</code> ·{' '}
                    <code className="text-[#3dff7a]">.bpf(60..12000)</code> · <code className="text-[#3dff7a]">.lpq / .res(0.1..20)</code>
                  </div>
                  <div>
                    <span className="text-[#8be9a8]">{h.spaceLabel}</span>{' '}
                    <code className="text-[#3dff7a]">.room(0..1)</code> (stereo hall) · <code className="text-[#3dff7a]">.delay(0..0.9)</code> (dual tape 3/16) ·{' '}
                    <code className="text-[#3dff7a]">.chorus(0..1)</code> ({h.guitarSynthsNote})
                  </div>
                  <div>
                    <span className="text-[#8be9a8]">{h.exprLabel}</span>{' '}
                    <code className="text-[#3dff7a]">.vib(0..1)</code> vibrato · <code className="text-[#3dff7a]">.gate(0.05..1.5)</code> {h.noteLengthWord} ·{' '}
                    <code className="text-[#3dff7a]">.duck(0..0.95)</code> {h.sidechainWord} · <code className="text-[#3dff7a]">.gain(0..2)</code>
                  </div>
                </div>
              </div>
            </div>
          )}

          {show('structure') && (
            <>
              <div className="border border-[#193d25] p-3 space-y-1.5 bg-[#060d08]">
                <div className="text-[#ffb454] font-bold">{h.structHeading}</div>
                <ul className="space-y-1 text-[11px] text-[#c5d6c9]">
                  <li>
                    <span className="text-[#8be9fd]">bpm(N)</span> ·{' '}
                    <span className="text-[#8be9fd]">song([4,&quot;intro&quot;], [8,&quot;verse&quot;], [8,&quot;chorus&quot;])</span> ·{' '}
                    <span className="text-[#8be9fd]">songBars(N)</span> ·{' '}
                    <span className="text-[#8be9fd]">modulate({h.modulateArgs})</span>
                  </li>
                  <li>
                    <span className="text-[#8be9fd]">note/n(&quot;e4 a4&quot;) · deg/d(&quot;0 2 4&quot;).scale(...) · chord/c(&quot;&lt;Am F&gt;&quot;) · samp/s(&quot;bd sd&quot;)</span>
                  </li>
                  <li>
                    <span className="text-[#8be9fd]">note(&#123; intro: &quot;...&quot;, verse: &quot;...&quot;, _: &quot;~&quot; &#125;)</span> —{' '}
                    {h.sectionMapNoteA} <code className="text-[#ffb454]">.pm(&#123; verse: .9, _: .1 &#125;)</code>{h.sectionMapNoteB}
                  </li>
                  <li>
                    <span className="text-[#8be9fd]">.only(&quot;chorus&quot;, &quot;solo&quot;)</span> ·{' '}
                    <span className="text-[#8be9fd]">.skip(&quot;intro&quot;)</span> ·{' '}
                    <span className="text-[#8be9fd]">.when(&quot;5-8, 12&quot;)</span> ·{' '}
                    <span className="text-[#8be9fd]">.unless(...)</span> ·{' '}
                    <span className="text-[#8be9fd]">arrange([4, p1], [8, p2])</span>
                  </li>
                  <li>
                    <span className="text-[#8be9fd]">.fast(N)</span> / <span className="text-[#8be9fd]">.slow(N)</span> /{' '}
                    <span className="text-[#8be9fd]">.loop(N)</span> / <span className="text-[#8be9fd]">.oct(-3..3)</span> /{' '}
                    <span className="text-[#8be9fd]">.scale(KEY)</span>
                  </li>
                  <li>
                    <span className="text-[#3dff7a]">[a b]</span> {h.subdivideWord} ·{' '}
                    <span className="text-[#3dff7a]">&lt;a b&gt;</span> {h.cyclePerBarWord} ·{' '}
                    <span className="text-[#3dff7a]">*N</span> {h.repeatInBarWord} ·{' '}
                    <span className="text-[#3dff7a]">!N</span> {h.repeatBarsWord} ·{' '}
                    <span className="text-[#3dff7a]">@N</span> {h.noteWeightWord} ·{' '}
                    <span className="text-[#3dff7a]">0,2,4</span> {h.chordWord} ·{' '}
                    <span className="text-[#8be9fd]">and/or/xor/not(A, &quot;x ~ x ~&quot;)</span> {h.rhythmFilterWord} ·{' '}
                    <code className="text-[#ffb454]">.match(&quot;D&quot;) .rhythm() .plain() .replace(&quot;0&quot;, &quot;sh&quot;) .lowest() .highest() .changed() .every(n) .prob(p)</code> ·{' '}
                    <span className="text-[#3dff7a]">~</span> {h.restWordHelp} · {h.notesWord}{' '}
                    <code className="text-[#ffb454]">e4 fs4 bf3</code> {h.orDegreesWord}{' '}
                    <code className="text-[#ffb454]">0..14</code>
                  </li>
                </ul>
              </div>

              <div className="border border-[#193d25] p-3 space-y-1.5 bg-[#060d08]">
                <div className="text-[#ffb454] font-bold">
                  {h.scalesHeading(SCALE_DEFS.length)} — {h.usageWord} scale(&quot;e&quot;, &quot;minor&quot;, 1)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-1 text-[10px]">
                  {SCALE_DEFS.map((s) => (
                    <div key={s.id} className="flex justify-between gap-1 border border-[#122b1b] px-1.5 py-0.5 bg-[#050b07]">
                      <span className="text-[#3dff7a]">{s.id}</span>
                      <span className="text-[#6fa883] truncate">{s.tag}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
