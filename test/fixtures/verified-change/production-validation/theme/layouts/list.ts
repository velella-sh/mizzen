export default ({ page, list }: { page: { title: string }; list: { records: readonly { id: string; title: string }[] } }) =>
  `<!doctype html>\n<html lang="en">\n<head><title>${page.title}</title></head>\n<body>\n<ul>\n${list.records
    .map((record) => `  <li><a href="./${record.id}/">${record.title}</a></li>`)
    .join("\n")}\n</ul>\n</body>\n</html>\n`;
