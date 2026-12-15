// Recebe a venda do formulário e grava uma linha na Base (多维表格) do Feishu.
// Variáveis de ambiente no Netlify:
//   FEISHU_APP_ID, FEISHU_APP_SECRET  (do app criado no Feishu Open Platform)
//   FEISHU_BASE_LINK                  (link da Base ou da planilha: aceita /wiki/..., /base/... ou /sheets/...)
// Planilha (Sheets): grava na aba "Vendas Formulário" (criada sozinha) e coloca as fotos dentro das células.
// Opcionais: FEISHU_TABLE_ID (senão usa a tabela do link ou a primeira da Base),
//            FEISHU_DOMAIN (senão é deduzido do link: feishu.cn → open.feishu.cn; larksuite → open.larksuite.com)
// As colunas que faltarem na tabela são criadas automaticamente na primeira venda.
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });

const TEXT = 1, NUM = 2, DATE = 5, ATT = 17;
const COLS = {
  'Data da venda': DATE, 'Nº NF': TEXT, 'Promotor': TEXT, 'Categoria': TEXT, 'Modelo': TEXT, 'Cor': TEXT, 'IMEI 1': TEXT,
  'Preço de varejo': NUM, 'Desconto': NUM, 'Preço da venda': NUM,
  'Crédito': NUM, 'Parcelas': NUM, 'Débito': NUM, 'Dinheiro': NUM, 'Pix': NUM, 'UME': NUM, 'Renova': NUM, 'PayJoy': NUM,
  'IoT produto': TEXT, 'IoT valor': NUM, 'Acessório produto': TEXT, 'Acessório valor': NUM, 'Capa modelo': TEXT, 'Capa valor': NUM,
  'Total pago': NUM, 'Resumo': TEXT, 'NF anexo': ATT, 'Foto da etiqueta': ATT, 'Canhoto maquininha': ATT
};

let cache = null;
const vistos = new Set(); // ids de venda já gravados (evita duplicar quando o celular reenvia)
const ABA = 'Vendas Formulário';
const col = i => { let r = ''; i++; while (i) { const m = (i - 1) % 26; r = String.fromCharCode(65 + m) + r; i = Math.floor((i - 1) / 26); } return r; };
const norm = c => String(Array.isArray(c) ? c.map(x => x.text || '').join('') : (c && c.text) || c || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[º°]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
// nomes de coluna aceitos na planilha (sem acento, maiúsculo) → campo do formulário
const ALIAS = {};
const A = (k, ...ns) => ns.forEach(n => ALIAS[norm(n)] = k);
A('foto:caixa', 'Foto da Caixa', 'Foto Caixa', 'Foto da etiqueta', 'Etiqueta');
A('foto:canhoto', 'Notinha', 'Canhoto', 'Canhoto maquininha', 'Comprovante');
A('foto:nf', 'Foto NF', 'Foto da NF', 'NF anexo', 'Anexo NF', 'Nota fiscal');
A('data', 'Data da venda', 'Data'); A('nf', 'Número NF', 'Numero da NF', 'Nº NF', 'N NF', 'NF');
A('promotor', 'Promotor', 'Promotora', 'Promotor(a)', 'Vendedor'); A('categoria', 'Categoria');
A('modelo', 'Modelo'); A('cor', 'Cor'); A('imei', 'IMEI', 'IMEI 1'); A('qt', 'QT', 'QTD', 'Quantidade');
A('varejo', 'Preço de varejo', 'Varejo'); A('desconto', 'Desconto'); A('venda', 'Preço de venda', 'Preço da venda');
A('parcelas', 'QT Parcelas', 'Parcelas', 'QTD Parcelas'); A('cred', 'Crédito'); A('deb', 'Débito'); A('din', 'Dinheiro');
A('pix', 'Pix'); A('ume', 'UME'); A('ren', 'Renova'); A('pj', 'PayJoy');
A('iot_n', 'IoT', 'IoT produto', 'Produto IoT'); A('iot_v', 'IoT valor', 'Valor IoT');
A('ace_n', 'Acessório', 'Acessórios', 'Acessório produto'); A('ace_v', 'Acessório valor', 'Acessórios valor', 'Valor acessório');
A('capa_n', 'Capa', 'Capa modelo'); A('capa_v', 'Capa valor', 'Valor capa');
A('total', 'Total pago', 'Total'); A('resumo', 'Resumo', 'Observação', 'Obs');
const ALTURA = 80; // altura das linhas com foto (px)
const altura = (api, app, sid, de, ate) => api(`/open-apis/sheets/v2/spreadsheets/${app}/dimension_range`, { method: 'PUT', body: JSON.stringify({ dimension: { sheetId: sid, majorDimension: 'ROWS', startIndex: de, endIndex: ate }, dimensionProperties: { fixedSize: ALTURA } }) }).catch(() => {});
// procura o IMEI na aba do mês da venda e na do mês anterior (só abas que já existem)
const soDig = v => (Array.isArray(v) ? v.map(x => (x && x.text) || '').join('') : typeof v === 'number' ? String(Math.round(v)) : (v && typeof v === 'object' ? (v.text || '') : String(v ?? ''))).replace(/\D/g, '');
async function imeiNaPlanilha(api, app, data, imei) {
  const d = data ? new Date(data + 'T12:00:00') : new Date();
  const ant = new Date(d.getFullYear(), d.getMonth() - 1, 15);
  const nomes = [MES[d.getMonth()] + '-' + d.getFullYear(), MES[ant.getMonth()] + '-' + ant.getFullYear()];
  const sheets = (await api(`/open-apis/sheets/v3/spreadsheets/${app}/sheets/query`)).sheets || [];
  for (const t of nomes) {
    const sh = sheets.find(x => norm(x.title) === t); if (!sh) continue;
    const cab = await lerCab(api, app, sh.sheet_id); if (!cab) continue;
    const ci = cab.head.findIndex(h => ALIAS[h] === 'imei'); if (ci < 0) continue;
    const c = col(ci);
    const v = ((await api(`/open-apis/sheets/v2/spreadsheets/${app}/values/${sh.sheet_id}!${c}${cab.headRow + 1}:${c}${cab.headRow + 3000}`)).valueRange || {}).values || [];
    const i = v.findIndex(r => r && soDig(r[0]) === imei);
    if (i >= 0) return { aba: sh.title, linha: cab.headRow + 1 + i };
  }
  return null;
}
const MES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
const ehCab = r => (r || []).some(c => ['DATA DA VENDA', 'IMEI', 'IMEI 1'].includes(norm(c)));
async function lerCab(api, app, sid) {
  const rows = ((await api(`/open-apis/sheets/v2/spreadsheets/${app}/values/${sid}!A1:BZ5`)).valueRange || {}).values || [];
  const i = rows.findIndex(ehCab);
  if (i < 0) return null;
  const head = rows[i].map(norm);
  let dateCol = head.findIndex(h => ALIAS[h] === 'data'); if (dateCol < 0) dateCol = head.findIndex(h => ALIAS[h]);
  return { headRow: i + 1, head, dateCol };
}
// Uma aba por mês, com o nome "DEZ-2026". Se a aba do mês não existe, copia a aba de vendas mais recente e limpa as linhas.
async function abaDoMes(api, app, data) {
  const d = data ? new Date(data + 'T12:00:00') : new Date();
  const titulo = MES[d.getMonth()] + '-' + d.getFullYear();
  if (cache.abas[titulo]) return cache.abas[titulo];
  const sheets = ((await api(`/open-apis/sheets/v3/spreadsheets/${app}/sheets/query`)).sheets || []).filter(x => !x.hidden);
  let sh = sheets.find(x => norm(x.title) === titulo);
  if (!sh) {
    // modelo: a aba de vendas mais recente (outra aba de mês) ou a primeira que tiver o cabeçalho
    const meses = sheets.filter(x => /^[A-Z]{3}-\d{4}$/.test(norm(x.title))).sort((a, b) => { const k = t => { const [m, y] = norm(t.title).split('-'); return +y * 12 + MES.indexOf(m); }; return k(b) - k(a); });
    let modelo = null;
    for (const x of [...meses, ...(cache.sheetParam ? sheets.filter(y => y.sheet_id === cache.sheetParam) : []), ...sheets]) { if (await lerCab(api, app, x.sheet_id)) { modelo = x; break; } }
    if (!modelo) {
      const r = await api(`/open-apis/sheets/v2/spreadsheets/${app}/sheets_batch_update`, { method: 'POST', body: JSON.stringify({ requests: [{ addSheet: { properties: { title: titulo, index: 0 } } }] }) });
      sh = { sheet_id: r.replies[0].addSheet.properties.sheetId };
      await api(`/open-apis/sheets/v2/spreadsheets/${app}/values`, { method: 'PUT', body: JSON.stringify({ valueRange: { range: `${sh.sheet_id}!A1:${col(PADRAO.length - 1)}1`, values: [PADRAO] } }) });
    } else {
      const r = await api(`/open-apis/sheets/v2/spreadsheets/${app}/sheets_batch_update`, { method: 'POST', body: JSON.stringify({ requests: [{ copySheet: { source: { sheetId: modelo.sheet_id }, destination: { title: titulo } } }] }) });
      sh = { sheet_id: r.replies[0].copySheet.properties.sheetId };
      // limpa os dados copiados nas colunas reconhecidas (fórmulas e formatação ficam)
      const cab = await lerCab(api, app, sh.sheet_id);
      const cd = col(cab.dateCol);
      const usadas = (((await api(`/open-apis/sheets/v2/spreadsheets/${app}/values/${sh.sheet_id}!${cd}${cab.headRow + 1}:${cd}${cab.headRow + 3000}`)).valueRange || {}).values || []);
      let ult = 0; usadas.forEach((r, i) => { if (r && r[0] !== null && r[0] !== '') ult = i + 1; });
      if (ult) for (let i = 0; i < cab.head.length; i++) {
        if (!ALIAS[cab.head[i]]) continue;
        await api(`/open-apis/sheets/v2/spreadsheets/${app}/values`, { method: 'PUT', body: JSON.stringify({ valueRange: { range: `${sh.sheet_id}!${col(i)}${cab.headRow + 1}:${col(i)}${cab.headRow + ult}`, values: Array.from({ length: ult }, () => ['']) } }) });
      }
    }
  }
  let cab = await lerCab(api, app, sh.sheet_id);
  if (!cab) throw new Error(`a aba ${titulo} não tem o cabeçalho (DATA DA VENDA / IMEI)`);
  // garante a coluna "Foto da NF" logo depois da "Notinha" (canhoto)
  if (!cab.head.some(h => ALIAS[h] === 'foto:nf')) {
    const ic = cab.head.findIndex(h => ALIAS[h] === 'foto:canhoto');
    const pos = ic >= 0 ? ic + 1 : cab.head.length;
    if (ic >= 0) await api(`/open-apis/sheets/v2/spreadsheets/${app}/insert_dimension_range`, { method: 'POST', body: JSON.stringify({ dimension: { sheetId: sh.sheet_id, majorDimension: 'COLUMNS', startIndex: pos, endIndex: pos + 1 }, inheritStyle: 'BEFORE' }) });
    await api(`/open-apis/sheets/v2/spreadsheets/${app}/values`, { method: 'PUT', body: JSON.stringify({ valueRange: { range: `${sh.sheet_id}!${col(pos)}${cab.headRow}:${col(pos)}${cab.headRow}`, values: [['Foto da NF']] } }) });
    cab = await lerCab(api, app, sh.sheet_id);
  }
  return (cache.abas[titulo] = { sid: sh.sheet_id, titulo, ...cab });
}
const PADRAO = ['Foto da Caixa', 'Notinha', 'Foto da NF', 'DATA DA VENDA', 'NÚMERO NF', 'PROMOTOR', 'CATEGORIA', 'MODELO', 'COR', 'IMEI', 'QT', 'PREÇO DE VAREJO', 'DESCONTO', 'PREÇO DE VENDA', 'QT PARCELAS', 'CRÉDITO', 'PIX', 'DÉBITO', 'DINHEIRO', 'UME', 'RENOVA', 'PAYJOY']; // { app, table, ok:Set } reaproveitado enquanto a função estiver quente

export default async (req) => {
  if (req.method !== 'POST') return json({ erro: 'Use POST' }, 405);
  const env = process.env;
  const link = env.FEISHU_BASE_LINK || '';
  if (!env.FEISHU_APP_ID || !env.FEISHU_APP_SECRET || (!link && !env.FEISHU_APP_TOKEN)) return json({ erro: 'Feishu não configurado' }, 503);
  const base = env.FEISHU_DOMAIN || (/larksuite/.test(link) ? 'https://open.larksuite.com' : 'https://open.feishu.cn');
  let b;
  try { b = await req.json(); } catch { return json({ erro: 'Dados inválidos' }, 400); }
  try {
    const t = await (await fetch(base + '/open-apis/auth/v3/tenant_access_token/internal', {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ app_id: env.FEISHU_APP_ID, app_secret: env.FEISHU_APP_SECRET })
    })).json();
    if (!t.tenant_access_token) throw new Error('login do app: ' + (t.msg || t.code));
    const auth = { Authorization: 'Bearer ' + t.tenant_access_token };
    const api = async (path, opt = {}) => {
      const r = await (await fetch(base + path, { ...opt, headers: { ...auth, ...(opt.body && typeof opt.body === 'string' ? { 'Content-Type': 'application/json; charset=utf-8' } : {}) } })).json();
      if (r.code !== 0) throw new Error(path.split('?')[0].split('/').slice(3, 5).join('/') + ': ' + r.msg + ' (' + r.code + ')');
      return r.data || {};
    };

    if (!cache) {
      let app = env.FEISHU_APP_TOKEN, table = env.FEISHU_TABLE_ID, kind = 'bitable', sheetParam = null;
      if (!app) {
        const u = new URL(link);
        const m = u.pathname.match(/\/(wiki|base|sheets)\/([A-Za-z0-9]+)/);
        if (!m) throw new Error('link não reconhecido');
        sheetParam = u.searchParams.get('sheet');
        if (m[1] === 'base') app = m[2];
        else if (m[1] === 'sheets') { app = m[2]; kind = 'sheet'; }
        else {
          const n = (await api('/open-apis/wiki/v2/spaces/get_node?token=' + m[2])).node || {};
          if (n.obj_type === 'sheet') kind = 'sheet';
          else if (n.obj_type !== 'bitable') throw new Error('o link não é Base nem planilha, é: ' + n.obj_type);
          app = n.obj_token;
        }
        table = table || u.searchParams.get('table');
      }
      if (kind === 'sheet') {
        cache = { kind, app, sheetParam, abas: {} };
      } else {
        if (!table) {
          const items = (await api(`/open-apis/bitable/v1/apps/${app}/tables?page_size=20`)).items || [];
          if (!items.length) throw new Error('a Base não tem tabela');
          table = items[0].table_id;
        }
        const have = new Set(((await api(`/open-apis/bitable/v1/apps/${app}/tables/${table}/fields?page_size=100`)).items || []).map(f => f.field_name));
        for (const [name, type] of Object.entries(COLS)) {
          if (have.has(name)) continue;
          await api(`/open-apis/bitable/v1/apps/${app}/tables/${table}/fields`, { method: 'POST', body: JSON.stringify({ field_name: name, type }) });
          have.add(name);
        }
        cache = { kind, app, table };
      }
    }
    const { app, table } = cache;
    const p0 = b.pays || {}, e0 = b.ex || {};
    if (cache.kind === 'sheet' && b.modo === 'altura') {
      const aba = await abaDoMes(api, app, b.data);
      const cd = col(aba.dateCol);
      const v = ((await api(`/open-apis/sheets/v2/spreadsheets/${app}/values/${aba.sid}!${cd}${aba.headRow + 1}:${cd}${aba.headRow + 3000}`)).valueRange || {}).values || [];
      let ult = 0; v.forEach((r, i) => { if (r && r[0] !== null && r[0] !== '') ult = i + 1; });
      if (ult) await altura(api, app, aba.sid, aba.headRow + 1, aba.headRow + ult);
      return json({ ok: true, aba: aba.titulo, linhas: ult });
    }
    if (cache.kind === 'sheet' && b.modo === 'foto') {
      // importação de foto antiga: acha a linha da venda e põe a foto na coluna pedida
      const aba = await abaDoMes(api, app, b.data);
      const { sid, head, headRow } = aba;
      const keys = head.map(h => ALIAS[h] || null);
      const ci = keys.indexOf(b.coluna);
      if (ci < 0) return json({ erro: 'coluna não encontrada: ' + b.coluna }, 400);
      const last = col(Math.max(head.length, 1) - 1);
      const rows = ((await api(`/open-apis/sheets/v2/spreadsheets/${app}/values/${sid}!A${headRow + 1}:${last}${headRow + 600}`)).valueRange || {}).values || [];
      const ix = k => keys.indexOf(k);
      const txt = v => Array.isArray(v) ? v.map(x => (x && x.text) || '').join('') : (v && typeof v === 'object' ? (v.text || '') : (v === null || v === undefined ? '' : String(v)));
      const dataDe = v => {
        if (typeof v === 'number') { const d = new Date(Math.round((v - 25569) * 864e5)); return d.toISOString().slice(0, 10); }
        const t = txt(v).trim(); let m;
        if ((m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/))) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
        if ((m = t.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})/))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
        return t;
      };
      const dig = v => txt(typeof v === 'number' ? Math.round(v) : v).replace(/\D/g, '');
      let alvo = -1;
      if (b.imei) alvo = rows.findIndex(r => r && dig(r[ix('imei')]) === String(b.imei));
      if (alvo < 0) {
        const cand = [];
        rows.forEach((r, i) => {
          if (!r) return;
          if (dataDe(r[ix('data')]) !== b.data) return;
          if (b.categoria && txt(r[ix('categoria')]).trim().toLowerCase() !== b.categoria.toLowerCase()) return;
          if (b.nf && dig(r[ix('nf')]) !== String(b.nf)) return;
          if (!b.nf && dig(r[ix('nf')])) return;
          if (!b.imei && dig(r[ix('imei')])) return;
          cand.push(i);
        });
        alvo = cand[b.ordem || 0] ?? -1;
      }
      if (alvo < 0) return json({ erro: 'venda não encontrada na planilha' }, 404);
      const n = headRow + 1 + alvo, c = col(ci) + n;
      await api(`/open-apis/sheets/v2/spreadsheets/${app}/values_image`, { method: 'POST', body: JSON.stringify({ range: `${sid}!${c}:${c}`, image: Array.from(bytes(b.foto.dados)), name: b.foto.nome || 'foto.jpg' }) });
      await altura(api, app, sid, n, n);
      return json({ ok: true, aba: aba.titulo, celula: c });
    }
    if (b.id && vistos.has(b.id)) return json({ ok: true, repetida: true });
    // IMEI que já está na planilha não entra de novo
    const imei0 = String(b.imei || '').replace(/\D/g, '');
    if (cache.kind === 'sheet' && imei0) {
      const dup = await imeiNaPlanilha(api, app, b.data, imei0);
      if (dup) return json({ erro: `o IMEI ${imei0} já está na planilha (aba ${dup.aba}, linha ${dup.linha})`, duplicado: true, ...dup }, 409);
    }
    if (cache.kind === 'sheet') {
      const aba = await abaDoMes(api, app, b.data);
      const { sid, head, headRow, dateCol } = aba;
      const v = {
        data: b.data ? b.data.split('-').reverse().join('/') : '', nf: b.nf, promotor: b.promotor, categoria: b.categoria,
        modelo: b.modelo, cor: b.cor, imei: b.imei || '', qt: b.celular ? 1 : '',
        varejo: b.varejo, desconto: b.desconto, venda: b.venda, parcelas: b.parcelas,
        cred: p0.cred, deb: p0.deb, din: p0.din, pix: p0.pix, ume: p0.ume, ren: p0.ren, pj: p0.pj,
        iot_n: e0.iot && e0.iot.n, iot_v: e0.iot && e0.iot.v, ace_n: e0.ace && e0.ace.n, ace_v: e0.ace && e0.ace.v,
        capa_n: e0.capa && e0.capa.n, capa_v: e0.capa && e0.capa.v, total: b.totalPago, resumo: b.texto
      };
      const keys = head.map(h => ALIAS[h] || null);
      // primeira linha com a coluna DATA DA VENDA vazia
      const cd = col(dateCol), lim = headRow + 3000;
      const colv = ((await api(`/open-apis/sheets/v2/spreadsheets/${app}/values/${sid}!${cd}${headRow + 1}:${cd}${lim}`)).valueRange || {}).values || [];
      let n = headRow + 1 + colv.findIndex(r => !r || r[0] === null || r[0] === '' || r[0] === undefined);
      if (n < headRow + 1) n = headRow + 1 + colv.length;
      // grava só nas colunas reconhecidas (as outras, como fórmulas, ficam como estão)
      const falhas = [];
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (!k || k.startsWith('foto:')) continue;
        const x = v[k];
        if (x === undefined || x === null || x === '' || x === 0) continue;
        let j = i; while (j + 1 < keys.length && keys[j + 1] && !keys[j + 1].startsWith('foto:') && ![undefined, null, '', 0].includes(v[keys[j + 1]])) j++;
        const vals = keys.slice(i, j + 1).map(kk => v[kk]);
        await api(`/open-apis/sheets/v2/spreadsheets/${app}/values`, { method: 'PUT', body: JSON.stringify({ valueRange: { range: `${sid}!${col(i)}${n}:${col(j)}${n}`, values: [vals] } }) });
        i = j;
      }
      const arq = { 'foto:caixa': b.caixa_foto, 'foto:canhoto': b.canhoto_foto, 'foto:nf': b.nf_arquivo };
      for (const [k, f] of Object.entries(arq)) {
        const i = keys.indexOf(k);
        if (i < 0 || !f || !f.dados) continue;
        const c = col(i) + n;
        try { await api(`/open-apis/sheets/v2/spreadsheets/${app}/values_image`, { method: 'POST', body: JSON.stringify({ range: `${sid}!${c}:${c}`, image: [...Buffer.from(f.dados, 'base64')], name: f.nome || 'foto.jpg' }) }); }
        catch (err) { falhas.push(k.slice(5)); }
      }
      await altura(api, app, sid, n, n);
      if (b.id) vistos.add(b.id);
      return json({ ok: true, aba: aba.titulo, linha: n, falhas });
    }

    const upload = async (f) => {
      if (!f || !f.dados) return undefined;
      const buf = Buffer.from(f.dados, 'base64');
      const fd = new FormData();
      fd.append('file_name', f.nome || 'arquivo');
      fd.append('parent_type', (f.tipo || '').startsWith('image/') ? 'bitable_image' : 'bitable_file');
      fd.append('parent_node', app);
      fd.append('size', String(buf.length));
      fd.append('file', new Blob([buf], { type: f.tipo || 'application/octet-stream' }), f.nome || 'arquivo');
      const d = await api('/open-apis/drive/v1/medias/upload_all', { method: 'POST', body: fd });
      return [{ file_token: d.file_token }];
    };

    const p = b.pays || {}, e = b.ex || {};
    const fields = {
      'Data da venda': b.data ? Date.parse(b.data + 'T12:00:00-03:00') : undefined,
      'Nº NF': b.nf, 'Promotor': b.promotor, 'Modelo': b.modelo, 'Cor': b.cor, 'IMEI 1': b.imei, 'Categoria': b.categoria,
      'Preço de varejo': b.varejo, 'Desconto': b.desconto, 'Preço da venda': b.venda,
      'Crédito': p.cred, 'Parcelas': b.parcelas, 'Débito': p.deb, 'Dinheiro': p.din, 'Pix': p.pix, 'UME': p.ume, 'Renova': p.ren, 'PayJoy': p.pj,
      'IoT produto': e.iot && e.iot.n, 'IoT valor': e.iot && e.iot.v,
      'Acessório produto': e.ace && e.ace.n, 'Acessório valor': e.ace && e.ace.v,
      'Capa modelo': e.capa && e.capa.n, 'Capa valor': e.capa && e.capa.v,
      'Total pago': b.totalPago, 'Resumo': b.texto,
      'NF anexo': await upload(b.nf_arquivo), 'Foto da etiqueta': await upload(b.caixa_foto), 'Canhoto maquininha': await upload(b.canhoto_foto)
    };
    for (const k of Object.keys(fields)) if (fields[k] === undefined || fields[k] === null || fields[k] === '' || fields[k] === 0) delete fields[k];

    const d = await api(`/open-apis/bitable/v1/apps/${app}/tables/${table}/records`, { method: 'POST', body: JSON.stringify({ fields }) });
    return json({ ok: true, id: d.record && d.record.record_id });
  } catch (err) {
    cache = null;
    return json({ erro: String((err && err.message) || err) }, 502);
  }
};
