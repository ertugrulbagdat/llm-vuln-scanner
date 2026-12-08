import { Fragment } from "react";

/**
 * Hafif YAML renklendirici — şablon dosyalarının alt kümesi için yeterli
 * (anahtarlar, liste öğeleri, dizeler, sayılar/bool, blok skalerler, yorumlar).
 * Tam bir ayrıştırıcı değildir; doğrulama sunucuda yapılır.
 */
const KEY_RE = /^(\s*(?:-\s+)?)([\w.-]+)(:)(\s*)(.*)$/;
const ITEM_RE = /^(\s*-\s+)(.*)$/;

function Value({ text }: { text: string }) {
  if (!text) return null;
  const hash = text.search(/\s#/);
  const value = hash >= 0 ? text.slice(0, hash) : text;
  const comment = hash >= 0 ? text.slice(hash) : "";
  let cls = "text-amber-200";
  if (/^[|>][+-]?\s*$/.test(value)) cls = "text-slate-500";
  else if (/^(true|false|null|~|-?\d+(\.\d+)?)\s*$/i.test(value)) cls = "text-violet-300";
  else if (/^\[.*\]\s*$/.test(value)) cls = "text-emerald-300";
  return (
    <>
      <span className={cls}>{value}</span>
      {comment && <span className="text-slate-500">{comment}</span>}
    </>
  );
}

export function YamlView({ source, header }: { source: string; header?: string }) {
  const lines = source.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  return (
    <pre className="font-mono text-[11.5px] leading-[1.65] whitespace-pre-wrap text-slate-200">
      {header && <span className="block text-slate-500"># {header}</span>}
      {lines.map((line, i) => {
        let content: React.ReactNode = line;
        if (/^\s*#/.test(line)) content = <span className="text-slate-500">{line}</span>;
        else {
          const key = line.match(KEY_RE);
          const item = !key && line.match(ITEM_RE);
          if (key) {
            content = (
              <>
                {key[1]}
                <span className="text-sky-300">{key[2]}</span>
                <span className="text-slate-500">{key[3]}</span>
                {key[4]}
                <Value text={key[5]} />
              </>
            );
          } else if (item) {
            content = (
              <>
                <span className="text-slate-500">{item[1]}</span>
                <Value text={item[2]} />
              </>
            );
          }
        }
        return (
          <Fragment key={i}>
            {content}
            {"\n"}
          </Fragment>
        );
      })}
    </pre>
  );
}
