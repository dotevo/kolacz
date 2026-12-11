import React, { useEffect, useRef, useState } from 'react';
import { SHARE_MAX_URL, ShareResult } from '../engine/share';
import { I18N, Lang } from '../i18n';

/** Result of "Share": the link plus the notes about what it contains (or why there is none). */
export const ShareDialog: React.FC<{ lang: Lang; result: ShareResult; onClose: () => void }> = ({
  lang,
  result,
  onClose,
}) => {
  const t = I18N[lang];
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const copy = async () => {
    if (!result.url) return;
    try {
      await navigator.clipboard.writeText(result.url);
      setCopied(true);
    } catch {
      inputRef.current?.select();
      try {
        setCopied(document.execCommand('copy'));
      } catch {
        /* the selected text can be copied by hand */
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3" onClick={onClose}>
      <div
        role="dialog"
        aria-label={t.shareDialogTitle}
        className="w-full max-w-lg border border-[#255c38] bg-[#06100a] p-3 space-y-2 text-[12px] text-[#c5d6c9]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-[#3dff7a] font-bold">{t.shareDialogTitle}</div>
        {result.status === 'full' && <div data-share-status="full">{t.shareFull}</div>}
        {result.status === 'noComments' && (
          <div data-share-status="noComments" className="text-[#ffb454]">
            {t.shareNoComments}
          </div>
        )}
        {result.status === 'tooLong' && (
          <div data-share-status="tooLong" className="text-[#ff5555]">
            {t.shareTooLong(result.length, SHARE_MAX_URL)}
          </div>
        )}
        {result.url && (
          <div className="flex gap-1.5">
            <input
              ref={inputRef}
              readOnly
              value={result.url}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 min-w-0 px-1.5 py-1 bg-black border border-[#1f4d2e] text-[#8be9a8] text-[11px] outline-none"
            />
            <button
              type="button"
              onClick={copy}
              className="px-2 py-1 border border-[#3dff7a] bg-[#3dff7a] text-black font-bold cursor-pointer shrink-0"
            >
              {copied ? t.shareCopied : t.shareCopy}
            </button>
          </div>
        )}
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-2 py-1 border border-[#255c38] text-[#8be9a8] hover:bg-[#3dff7a] hover:text-black cursor-pointer"
          >
            {t.shareClose}
          </button>
        </div>
      </div>
    </div>
  );
};
