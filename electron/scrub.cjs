// Strips anything that could be personal out of error text before it is kept or put in a bug report.
// Error messages are mostly code words, but some quote what they choked on (a JSON error repeats part
// of the record) or name files and folders. Names the planner knows are also removed by the window
// (src/lib/problems.ts); this side can't see the data, so it works by shape.

/** Quoted words worth keeping: code identifiers ('score') and browser type names ('HTMLElement'). */
const CODE_WORD = /^(?:[a-z][\w$.:-]*|[\d.,:%-]+|HTML\w*|Node|Element|Window|Document|Storage|Object|Array|Map|Set|Date|String|Number|Promise)$/;

function scrub(input) {
  return (
    String(input)
      // Unexpected token 'A', ..."ana","notes":"..." is not valid JSON
      .replace(/(Unexpected [\w-]+)[\s\S]*?( is not valid JSON)/g, '$1 [text]$2')
      // Stack frames keep the file name and position, not the folders above it.
      .replace(/\((?:file:\/\/\/?|[A-Za-z]:[\\/]|\/)[^)\n]*[\\/]([^\\/)\n]+)\)/g, '($1)')
      .replace(/^(\s*at (?:async )?)(?:file:\/\/\/?|[A-Za-z]:[\\/]|\/)[^\n]*[\\/]([^\\/\n]+)$/gm, '$1$2')
      .replace(/https?:\/\/([^\s/'")]+)[^\s'")]*/g, (url, host) => (/^localhost|^127\.|^react\.dev$/.test(host) ? url : `${host}/[path]`))
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
      .replace(/(?<![\w'])'(.*?)'(?!\w)|"(.*?)"|`(.*?)`/g, (all, a, b, c) =>
        CODE_WORD.test(a ?? b ?? c ?? '') ? all : `${all[0]}[text]${all[0]}`,
      )
      .replace(/(?:file:\/\/\/?|\b[A-Za-z]:[\\/]|(?<![\w.])\/(?:Users|home|Volumes|private|var|Applications)\/)[^\n]*/g, '[path]')
      .replace(/\b\d{4}-\d{2}-\d{2}(?!T)\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, '[date]')
      .replace(/(?<!\d)(?:\+?1[-. ]?)?\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}(?!\d)/g, '[phone]')
  );
}

module.exports = { scrub };
