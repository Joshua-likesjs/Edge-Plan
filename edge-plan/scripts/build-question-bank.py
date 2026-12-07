#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Edge Plan — Construção do banco de questões a partir de ../raw-txts/.

Fontes:
  - Provas oficiais com texto integral:
      Inteli-2022.1.txt (72 questões, "QUESTÃO NN |" + ALTERNATIVA CORRETA)
      Inteli-2022.2.txt (24 questões, mesmo formato + JUSTIFICATIVA DOS DISTRATORES)
      Inteli-2024.txt   (~54 questões, sem numeração; "Gabarito:" + "Solução:")
      Inteli-2025.txt   (~62 questões, sem numeração; "Solução:" com 5 opções antes)
  - Simulados 1–8 (Gabaritando a Inteli): PDFs de imagem — apenas tabela de
    gabarito em texto (Nº → letra → CAP → bloco). As questões são recortes das
    provas oficiais: servem como evidência de duplicação/tema, não como fonte
    de enunciado.
  - eixo prova.txt: print da plataforma Adalove (duas camadas de texto
    sobrepostas) — apenas leitura de contexto, sem questões extraíveis.

Pipeline:
  1. Extração por formato (parsers dedicados por prova).
  2. Deduplicação por similaridade de enunciado (normalização + difflib).
  3. Filtro anti-figura: exclui questões cujo enunciado/alternativas dependam
     indispensavelmente de imagem/figura/gráfico.
  4. Classificação: topic_tags (CAP 1..18, SUPLEMENTO) + difficulty_tag
     calibrada pela progressão dos 4 blocos do Edital 2027.
  5. Saída: data/questions/question-bank.json + data/exams/simulado-oficial-{1..5}.json
     + data/reports/question-bank-report.json
"""

import json
import os
import re
import sys
import unicodedata
import uuid
from collections import Counter, defaultdict
from difflib import SequenceMatcher

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # edge-plan/
RAW = os.path.normpath(os.path.join(BASE, '..', 'raw-txts'))
OUT_QUESTIONS = os.path.join(BASE, 'data', 'questions', 'question-bank.json')
OUT_EXAMS_DIR = os.path.join(BASE, 'data', 'exams')
OUT_REPORT = os.path.join(BASE, 'data', 'reports', 'question-bank-report.json')

# ------------------------------------------------------------------ */
# Catálogo oficial de capítulos (data/chapters/volume-{1,2,3}.json)   */
# ------------------------------------------------------------------ */

CHAPTERS = {}  # code -> {volume, title, edital_topic}
for v in (1, 2, 3):
    path = os.path.join(BASE, 'data', 'chapters', f'volume-{v}.json')
    with open(path, encoding='utf-8') as f:
        for ch in json.load(f):
            CHAPTERS[ch['code']] = ch

# Mapeia o número do CAP (1..18) para o código oficial.
CAP_NUM_TO_CODE = {}
for code in CHAPTERS:
    m = re.match(r'^CAP (\d+)$', code)
    if m:
        CAP_NUM_TO_CODE[int(m.group(1))] = code

# ------------------------------------------------------------------ */
# Utilidades                                                          */
# ------------------------------------------------------------------ */

def read_lines(name):
    with open(os.path.join(RAW, name), encoding='utf-8-sig') as f:
        return f.read().split('\n')

def clean_md(text):
    """Normaliza um bloco de texto extraído para Markdown legível."""
    text = text.replace('\u00ad', '')  # soft hyphen
    lines = [l.rstrip() for l in text.split('\n')]
    # remove rodapés/cabeçalhos de página que vazam na extração
    lines = [l for l in lines
             if 'Processo de Admissão' not in l
             and not re.match(r'^P[áa]gin', l.strip())
             and 'PágiPnáagi' not in l
             and 'PáginPaág' not in l
             and not re.match(r'^P[áa]g\s*\d', l.strip())]
    # junta linhas quebradas por largura (linha anterior não termina em pontuação
    # e a próxima começa minúscula) preservando parágrafos (linha vazia)
    out = []
    buf = ''
    for l in lines:
        s = l.strip()
        if not s:
            if buf:
                out.append(buf)
                buf = ''
            continue
        if not buf:
            buf = s
        else:
            # heurística de junção de linha quebrada
            if (buf.endswith((';', ':', '·')) or
                    re.search(r'[a-z0-9%,)\u2019”\]]$', buf) and re.match(r'^[a-z0-9%(“\[]', s)):
                buf = buf + ' ' + s
            else:
                buf = buf + '\n' + s
    if buf:
        out.append(buf)
    return '\n\n'.join(out)

def strip_accents(s):
    return ''.join(c for c in unicodedata.normalize('NFD', s)
                   if unicodedata.category(c) != 'Mn')

# Dígitos matemáticos Unicode (𝟎𝟏𝟐…, 𝟬𝟭𝟮…) → ASCII
_MATH_DIGITS = {
    0x1D7CE: '0', 0x1D7CF: '1', 0x1D7D0: '2', 0x1D7D1: '3', 0x1D7D2: '4',
    0x1D7D3: '5', 0x1D7D4: '6', 0x1D7D5: '7', 0x1D7D6: '8', 0x1D7D7: '9',
    0x1D7D8: '0', 0x1D7D9: '1', 0x1D7DA: '2', 0x1D7DB: '3', 0x1D7DC: '4',
    0x1D7DD: '5', 0x1D7DE: '6', 0x1D7DF: '7', 0x1D7E0: '8', 0x1D7E1: '9',
    0x1D7E2: '0', 0x1D7E3: '1', 0x1D7E4: '2', 0x1D7E5: '3', 0x1D7E6: '4',
    0x1D7E7: '5', 0x1D7E8: '6', 0x1D7E9: '7', 0x1D7EA: '8', 0x1D7EB: '9',
    0x1D7EC: '0', 0x1D7ED: '1', 0x1D7EE: '2', 0x1D7EF: '3', 0x1D7F0: '4',
    0x1D7F1: '5', 0x1D7F2: '6', 0x1D7F3: '7', 0x1D7F4: '8', 0x1D7F5: '9',
    # maiúsculas matemáticas 𝟐𝟎𝟐𝟎 (negrito) já cobertas acima;
    0x2460: '1', 0x2461: '2', 0x2462: '3', 0x2463: '4', 0x2464: '5',
}

def normalize_for_dedup(s):
    """Chave de deduplicação/gabarito: dígitos Unicode → ASCII, sem acentos,
    minúscula, só alfanumérico."""
    s = s.translate(_MATH_DIGITS)
    s = strip_accents(s.lower())
    s = re.sub(r'[^a-z0-9]', '', s)
    return s

def similar(a, b):
    return SequenceMatcher(None, a, b).ratio()

# ------------------------------------------------------------------ */
# Filtro anti-figura                                                  */
# ------------------------------------------------------------------ */

# Padrões que indicam dependência indispensável de imagem/figura/gráfico.
FIGURE_PATTERNS = [
    r'conforme\s+(a\s+)?figura',
    r'nesta\s+figura',
    r'na\s+figura\s+(a\s+seguir|abaixo|acima|ao\s+lado)',
    r'figura\s+(a\s+seguir|abaixo|acima|ao\s+lado)',
    r'(conforme|na|nesta|da|na)\s+imagem',
    r'(na|nesta|da|pela)\s+(imagem|figura)\s+a\s+seguir',
    r'de\s+acordo\s+com\s+o\s+gr[aá]fico',
    r'(no|pelo|pela|do|da)\s+gr[aá]fico\s+(a\s+seguir|abaixo|acima|ao\s+lado)',
    r'gr[aá]fico\s+(a\s+seguir|abaixo|acima|ao\s+lado)',
    r'(no|pelo|do|da)\s+desenho\s+(a\s+seguir|abaixo|acima)',
    r'(conforme|de\s+acordo\s+com)\s+o\s+desenho',
    r'(abaixo|a\s+seguir)\s+(mostra|representa|ilustra|indica)\s+(o|a|os|as)?\s*(gr[aá]fico|imagem|figura|diagrama)',
    r'(o|a)\s+(gr[aá]fico|imagem|figura|diagrama)\s+(abaixo|a\s+seguir|ao\s+lado)',
    r'segundo\s+o\s+gr[aá]fico',
    r'mostrado\s+na\s+(imagem|figura)',
    r'representado\s+(na|pelo|pela)\s+(imagem|figura|gr[aá]fico)',
    r'visto\s+(na|de\s+acordo\s+com\s+a)\s+(imagem|figura|tela)',
    r'conforme\s+mostra\s+(a|o)\s+(imagem|figura|gr[aá]fico)',
    r'a\s+partir\s+da\s+imagem\s+desse\s+gr[aá]fico',
    r'apresentado\s+(nesta|na|pelo|pela)\s+(imagem|figura|tabela\s+na\s+imagem)',
    r'(nas|nas)\s+c[eé]lulas\s+selecionadas\s+nessa\s+imagem',
    r'veja\s+a\s+figura',
    r'como\s+(mostra|indicado)\s+(na|no)\s+(figura|imagem|gr[aá]fico)',
    r'sinalizadas\s+na\s+imagem',
    r'(imagem|figura|gr[aá]fico)\s+(acima|abaixo|a\s+seguir)',
    # medida/valor está somente na figura (indispensável para resolver)
    r'indicad[oa]\s+na\s+figura',
    r'mostrad[oa]\s+na\s+figura',
    r'indicad[oa]\s+na\s+imagem',
]
FIGURE_RE = re.compile('|'.join(FIGURE_PATTERNS), re.IGNORECASE)

# Salvaguardas: se os valores estão descritos no texto, a menção à figura é
# apenas ilustrativa e a questão continua resolvível.
FIGURE_OK_PATTERNS = [
    r'diagrama\s+de\s+venn\s+(abaixo\s+)?representa',
]
FIGURE_OK_RE = re.compile('|'.join(FIGURE_OK_PATTERNS), re.IGNORECASE)

# Fórmulas/valaus essenciais perdidos na extração (a fórmula era imagem):
# frases que introduzem uma fórmula que não aparece no texto seguinte.
FORMULA_INTRO_RE = re.compile(
    r'(modelagem\s+matem[áa]tica\s+.{0,40}[ée]\s+dada\s+por|'
    r'fun[çc][ãa]o\s+.{0,30}([ée]\s+dada|descreve)|'
    r'equa[çc][ãa]o\s+.{0,30}[ée]\s+dada\s+por|'
    r'express[ãa]o\s+.{0,30}[ée]\s+dada\s+por)', re.IGNORECASE)
FORMULA_TOKEN_RE = re.compile(r'[=√^∑∫]|\b(log|ln|sen|cos|tg|f\s*\()', re.IGNORECASE)

def depends_on_figure(statement, options_text, solution=''):
    """True se a questão depende indispensavelmente de imagem para ser resolvida."""
    hay = statement + '\n' + options_text
    if FIGURE_RE.search(hay):
        return True
    # fórmula anunciada mas ausente do texto (era imagem): procura um token
    # matemático na mesma frase ou na seguinte
    for m in FORMULA_INTRO_RE.finditer(statement):
        window = statement[m.end():m.end() + 120]
        if not FORMULA_TOKEN_RE.search(window):
            return True
    return False

# ------------------------------------------------------------------ */
# Classificação temática (topic_tags)                                 */
# ------------------------------------------------------------------ */

TOPIC_RULES = [
    # (regex aplicado ao enunciado+alternativas, [CAP n,...], peso)
    (r'porcentagem|percentual|varia[çc][ãa]o\s+(percentual|cambial)|desconto|(aumento|aumentar[aá]?|reduzir|redu[çc][ãa]o|desconto)\s+(de\s+)?\d+\s*%|(em|de)\s+\d+\s*%|fator\s+multiplicativo|lucro\s+(sobre|em\s+rela)|abaixo\s+do\s+valor|acima\s+do\s+valor', [1], 3),
    (r'regra\s+de\s+tr[êe]s|proporcional|raz[ãa]o|escala|velocidade\s+m[ée]dia|raz[ãa]o\s+[áa]urea|torricelli|propor[çc][ãa]o', [2], 3),
    (r'm[ée]dia\s+(aritm[ée]tica|ponderada|simples)|mediana|moda|desvio\s+padr[ãa]o|amplitude|estat[íi]stica|pesquisa\s+survey|correla[çc][ãa]o', [3], 3),
    (r'diagrama\s+de\s+venn|conjuntos?|interse[çc][ãa]o|uni[ãa]o\s+de\s+conjuntos|pertencem\s+ao\s+mesmo\s+conjunto|apenas\s+um\s+(tipo|aplicativo|assunto)|duas\s+caracter[íi]sticas', [4], 3),
    (r'sistema\s+(de\s+)?equa[çc][õo]es|equa[çc][õo]es\s+lineares|m[ée]todo\s+(da\s+adi[çc][ãa]o|da\s+substitui[çc][ãa]o)|duas\s+inc[óo]gnitas|duas\s+(equa|informa)[çc]', [5], 3),
    (r'progress[ãa]o\s+(aritm[ée]tica|geom[ée]trica)|\bPA\b|\bPG\b|termo\s+geral|sequ[êe]ncia\s+(num[ée]rica|de\s+)|fibo|termos\s+consecutivos\s+de\s+uma\s+(pa|pg)|sprint|backlog', [6], 3),
    (r'permuta|combina|arranjo|anagrama|princ[íi]pio\s+(fundamental\s+da\s+)?contagem|fatorial|anagramas|possibilidades\s+(de|distintas)|quantidade\s+de\s+senhas|senhas\s+(distintas|diferentes)|princ[íi]pio\s+multiplicativo|estandes\s+dispostos|ordens?\s+distintas|ordena[çc][ãa]o\s+de\s+lista|selection\s+sort', [7], 3),
    (r'probabilidade|bayes|espa[çc]o\s+amostral|eventos\s+independentes|mutuamente\s+exclusiv|binomial|bernoulli|az[aá]r|lan[çc]ando?\s+(uma\s+)?(moeda|dado)|sorteio|aleat[óo]ri|gera[çc][ãa]o\s+de\s+mapas', [8], 3),
    (r'base\s+(2|10|bin[áa]ria|decimal|hexadecimal|octal)|sistema\s+de\s+numera[çc][ãa]o|bin[áa]rio|hexadecimal|convers[ãa]o\s+de\s+base|algarismos?\s+(bin[áa]rios|em\s+bin[áa]rio)|bits?\b|bytes?\b|megabytes?|\bMB\b|\bGB\b|\bTB\b|armazenamento|hash\s+[uú]nico|bloco\s+de\s+dados', [9], 3),
    (r'matriz|matrizes|determinante|inversa\s+de\s+matriz|linha\s+e\s+coluna|multiplica[çc][ãa]o\s+de\s+matrizes|matricial|tabela.*(linhas?\s+e\s+colunas?)', [10], 3),
    (r'fun[çc][ãa]o\s+(afim|linear|quadr[áa]tica|composta|do\s+primeiro\s+grau|do\s+segundo\s+grau)|par[áa]bola|v[ée]rtice|discriminante|bhaskara|ra[íi]zes\s+da\s+fun|composi[çc][ãa]o\s+de\s+fun|lei\s+da\s+fun|dom[íi]nio|imagem\s+da\s+fun|gr[áa]fico\s+da\s+fun|equa[çc][ãa]o\s+da\s+retа', [11], 3),
    (r'[áa]rea\s+(do|da|de)\s+(tri[âa]ngulo|c[íi]rculo|quadrado|ret[âa]ngulo|trap[ée]zio|setor|losango)|per[íi]metro|pit[áa]goras|semelhan[çc]a\s+de\s+tri[âa]ngulos|[âa]ngulo\s+inscrito|ap[óo]tema|geometria\s+plana|pol[íi]gonos?\s+regulares|trap[ée]zio', [12], 3),
    (r'exponencial|logaritmo|logar[íi]tmica|juros\s+compostos|crescimento\s+(exponencial|populacional)|meia-?vida|decaimento|\blog_?\d|\be\^|e\s*=\s*2,?7|cresce.*(dobro|metade)|dobra\s+a\s+cada', [13], 3),
    (r'seno|cosseno|tangente|trigonometria|\bsen\s*\(|\bcos\s*\(|\btg\s*\(|[âa]ngulo\s+de\s+eleva|lei\s+(dos\s+senos|dos\s+cossenos|do\s+seno|do\s+cosseno)|radiano|identidade\s+trigonom|[âa]ngulos?\s+(complementares|suplementares)', [14], 3),
    (r'plano\s+cartesiano|equa[çc][ãa]o\s+(da\s+reta|reduzida|geral\s+da\s+reta)|coeficiente\s+angular|declividade|ponto\s+m[ée]dio|dist[âa]ncia\s+(entre\s+dois\s+pontos|ponto-reta)|circunfer[êe]ncia|raio\s+da\s+circunfer|antenas?\s+emissoras|x[²2]\s*\+\s*y[²2]', [15], 3),
    (r'par[áa]bola.*(v[ée]rtice|foco|diretriz|tangente)|tangente\s+(à|a)\s+par[áa]bola|foco\s+da\s+par[áa]bola|m[áa]ximo\s+ou\s+m[íi]nimo|otimiza|lucro\s+m[áa]ximo|v[ée]rtice\s+da\s+par[áa]bola|lucro\s+m[áa]ximo|receita\s+m[áa]xima', [16], 3),
    (r'prisma|pir[âa]mide|cilindro|cone|esfera|volume\s+(do|da|de\s+um)|s[óo]lido|aresta|v[ée]rtices\s+do\s+s[óo]lido|geometria\s+espacial|vetor(es)?\s+(unit|perpendicular)|produto\s+escalar|consumo\s+energ[ée]tico|consumo\s+de\s+energia', [17], 3),
    (r'c[ôo]nica|elipse|hip[ée]rbole|polin[ôo]mio|ra[íi]zes\s+(do\s+polin[ôo]mio|de\s+um\s+polin[ôo]mio)|grau\s+do\s+polin[ôo]mio|resto\s+da\s+divis[ãa]o|racioc[íi]nio\s+l[óo]gico|tautologia|contradi[çc][ãa]o|verdade\s+l[óo]gica|afirma[çc][õo]es?\s+.(verdadeiras?|falsas?)|l[óo]gica\s+de\s+programa|desconfia|mentira|verdadeira\s+afirma', [18], 3),
    (r'juros\s+simples|montante|taxa\s+(de\s+juros|nominal|efetiva)|rendimento|capital\s+inicial|investimento|ipo|oferta\s+p[úu]blica|bolsa\s+de\s+valores|\ba[çc][õo]es\s+da\s+(empresa|companhia)|pre[çc]o\s+(de\s+fechamento|das\s+a[çc][õo]es)|corretora', [13, 1], 2),
    (r'm[ée]dia\b|valor\s+m[ée]dio|em\s+m[ée]dia', [3], 2),
    (r'divis[íi]vel|divis[ãa]o\s+euclidiana|mdc|mmc|resto\s+da\s+divis[ãa]o|n[úu]meros?\s+primos?|fatora[çc][ãa]o', [9], 2),
    (r'sequ[êe]ncia|recorr[êe]ncia|termo\s+seguinte|pr[óo]ximo\s+termo|intera[çc][ãa]o|multiplicado\s+por\s+um\s+mesmo|dobra', [6], 2),
    (r'moeda|dado\s+honesto|baralho|cartas|urna', [8], 2),
    (r'senha|palavras?-chave|criptograf', [7, 9], 2),
    (r'tabela.*(distribui[çc][ãa]o|frequ[êe]ncia)', [3], 2),
    (r'equa[çc][ãoa]o\s+de\s+(1|2|primeiro|segundo)\s*grau|ra[íi]zes?\s+da\s+equa', [11], 2),
    (r'velocidade|tempo\s+de\s+(queda|percurso|resposta)|lat[êe]ncia|horas?\s+(por\s+(m[êe]s|dia|semana))', [2, 6], 2),
    (r'grama|quilograma|metro\s+(quadrado|c[úu]bico)|litro|tonelada', [2], 2),
    (r'software|aplicativo|programa|algoritmo|servidor|dados|usu[áa]rio|plataforma|download|upload', [18], 1),
]

# Marcadores "extra_dificil" (Edital 2027: Ba yes tabular, Markov, análise de
# existência/monotonicidade, cadeias de 4+ degraus).
EXTRA_HARD_PATTERNS = [
    (r'cadeia\s+de\s+markov|matriz\s+de\s+transi[çc][ãa]o|probabilidade\s+de\s+transi[çc][ãa]o|estado\s+absorvente', 'markov'),
    (r'teorema\s+de\s+bayes|bayes|tabela\s+de\s+bayes|probabilidade\s+a\s+posteriori|revista\s+bayes|preval[êe]ncia|sensibilidade.*falso-?positivo|falso-?positivo', 'bayes'),
    (r'exist[êe]ncia\s+de\s+solu|monoton(ia|icamente)|crescente\s+ou\s+decrescente\s+em\s+todo|an[áa]lise\s+de\s+exist[êe]ncia|n[ãa]o\s+possui\s+solu[çc][ãa]o\s+(real|inteira)|provar\s+que\s+n[ãa]o\s+existe', 'existencia_monotonicidade'),
    (r'4\s*(ou\s+mais)?\s*degraus|cadeia\s+de\s+4|quatro\s+degraus|sucess[ãa]o\s+de\s+4|encadeamento\s+de\s+4', 'cadeia_4'),
]

def classify_topics(statement, options_text, solution=''):
    hay = strip_accents((statement + '\n' + options_text).lower())
    scores = defaultdict(int)
    for pattern, caps, weight in TOPIC_RULES:
        if re.search(pattern, hay, re.IGNORECASE):
            for c in caps:
                scores[c] += weight
    if not scores:
        return ['SUPLEMENTO'], None
    ranked = sorted(scores.items(), key=lambda kv: -kv[1])
    top = [c for c, s in ranked if s >= 2][:3]
    if not top:
        top = [ranked[0][0]]
    primary = top[0]
    tags = [f'CAP {c}' for c in top]
    return tags, primary

def detect_extra_hard(statement, options_text, solution=''):
    hay = strip_accents((statement + '\n' + options_text + '\n' + solution).lower())
    for pattern, kind in EXTRA_HARD_PATTERNS:
        if re.search(pattern, hay, re.IGNORECASE):
            return kind
    return None

def difficulty_for(cap_num, extra_kind, block_number=None):
    """Dificuldade calibrada pela escada do Edital 2027.
    CAP 1–6 → facil/media; CAP 7–12 → media/dificil; CAP 13–18 → dificil/extra_dificil;
    Bayes tabular, Markov, existência/monotonicidade, cadeias 4+ → extra_dificil.
    """
    if extra_kind:
        return 'extra_dificil'
    if cap_num is None:
        return 'media'  # SUPLEMENTO
    if cap_num <= 6:
        return 'facil'
    if cap_num <= 12:
        return 'media'
    return 'dificil'

# Dificuldade numérica para ordenar a escada dentro de cada bloco.
DIFF_ORDER = {'facil': 0, 'media': 1, 'dificil': 2, 'extra_dificil': 3}

# ------------------------------------------------------------------ */
# Parser: Inteli 2022.1 / 2022.2                                      */
# ------------------------------------------------------------------ */

EXAM_SOURCES = [
    # (nome do arquivo, source_id base, rótulo) — Inteli-2022.1.txt contém na
    # verdade TRÊS provas embutidas (2022.1, 2022.2 e 2023), separadas pelos
    # cabeçalhos "PROCESSO SELETIVO / Graduação / <ano>".
    ('Inteli-2022.1.txt', '2022.1'),
    ('Inteli-2022.1.txt', '2022.2'),
    ('Inteli-2022.1.txt', '2023'),
    # cópia integral da prova 2022.2 COM soluções completas + justificativa
    # dos distratores — usada para enriquecer a 2022.2 embutida (que vem sem
    # solução); é deduplicada automaticamente contra a embutida.
    ('Inteli-2022.2.txt', '2022.2-full'),
]

def split_exam_sections(lines):
    """Divide o arquivo pelos cabeçalhos 'PROCESSO SELETIVO … <ano>'.
    Retorna {ano: [linha_inicio_exclusiva, linha_fim_exclusiva)} sobre `lines`."""
    bounds = []
    for i, l in enumerate(lines):
        if l.strip() == 'PROCESSO SELETIVO':
            # ano aparece nas ~4 linhas seguintes
            window = lines[i:i + 6]
            year = None
            for w in window:
                m = re.match(r'^(20\d{2}(?:\.\d)?)\s*$', w.strip())
                if m:
                    year = m.group(1)
                    break
            if year:
                bounds.append((year, i))
    sections = {}
    for k, (year, start) in enumerate(bounds):
        end = bounds[k + 1][1] if k + 1 < len(bounds) else len(lines)
        sections.setdefault(year, (start, end))
    return sections

def parse_2022(fname, source, line_range=None):
    """Questões 'QUESTÃO NN | ...' com opções A–E, RASCUNHO, RESOLUÇÃO,
    ALTERNATIVA CORRETA: X e solução (2022.2 tem JUSTIFICATIVA DOS DISTRATORES).
    `line_range`=(lo,hi) restringe o parsing a uma prova embutida no arquivo."""
    lines = read_lines(fname)
    if line_range is not None:
        lo, hi = line_range
        lines = lines[lo:hi]
    qidx = [i for i, l in enumerate(lines) if re.match(r'^QUESTÃO \d+ \|', l)]
    # cadernos dentro da mesma prova (numeração 1–24 reinicia): prefixo S{n}
    sect_of = {}
    prev_num = 0
    si = 0
    for i in qidx:
        n = int(re.match(r'^QUESTÃO (\d+)', lines[i]).group(1))
        if n <= prev_num:
            si += 1
        sect_of[i] = si
        prev_num = n

    questions = []
    for k, i0 in enumerate(qidx):
        i1 = qidx[k + 1] if k + 1 < len(qidx) else len(lines)
        block = lines[i0:i1]
        header = block[0]
        qnum = int(re.match(r'^QUESTÃO (\d+)', header).group(1))
        sect = sect_of[i0]
        # external_code distingue o caderno quando a prova tem mais de um
        sec_prefix = f'S{sect + 1}' if si > 0 else ''
        # opções A–E: 1ª sequência crescente A→B→C→D→E de linhas de opção
        # (linhas em branco entre opções NÃO resetam a sequência)
        seq = []
        for i, l in enumerate(block):
            mm = re.match(r'^([A-E]) (.+)$', l)
            if not mm:
                continue
            letter = mm.group(1)
            expect = chr(65 + len(seq))
            if letter == expect:
                seq.append((letter, mm.group(2).strip(), i))
                if len(seq) == 5:
                    break
            else:
                seq = [(letter, mm.group(2).strip(), i)] if letter == 'A' else []
        if len(seq) != 5:
            # sem opções em texto → dependente de imagem (alternativas eram imagens)
            questions.append(dict(
                source=source, number=qnum, section_prefix=sec_prefix,
                statement=clean_md('\n'.join(block).split('|', 1)[1] if '|' in block[0] else '\n'.join(block)),
                options=[], correct=None, solution='', skipped_reason='opções_em_imagem'))
            continue
        options = [(k2, t) for k2, t, _ in seq]
        # enunciado: linhas do header até a 1ª opção (sem as opções)
        stmt_lines = block[:seq[0][2]]
        statement = clean_md('\n'.join(stmt_lines).split('|', 1)[1])
        # gabarito
        correct = None
        for l in block:
            m = re.match(r'^ALTERNATIVA CORRETA:?\s*([A-E])', l.strip())
            if m:
                correct = m.group(1)
                break
        # solução: entre ALTERNATIVA CORRETA e o rodapé/justificativa
        sol_start = None
        for i, l in enumerate(block):
            if l.strip().startswith('ALTERNATIVA CORRETA'):
                sol_start = i + 1
                break
        solution = ''
        if sol_start is not None:
            tail = block[sol_start:]
            # 2022.2: corta na JUSTIFICATIVA DOS DISTRATORES (vai para traps)
            cut = len(tail)
            for i, l in enumerate(tail):
                if l.strip().startswith('JUSTIFICATIVA DOS DISTRATORES'):
                    cut = i
                    break
            tail = tail[:cut]
            # remove rodapés de página (padrões duplicados do tipo 'PáginPaág 2ina 2' e afins)
            tail = [l for l in tail
                    if not re.match(r'^P[áa]gin', l.strip())
                    and not re.match(r'^P[áa]g\s', l.strip())
                    and 'PágiPnáagi' not in l
                    and l.strip() != '']
            solution = clean_md('\n'.join(tail))
        questions.append(dict(
            source=source, number=qnum, section_prefix=sec_prefix, statement=statement,
            options=options, correct=correct, solution=solution,
            skipped_reason=None))
    return questions

# ------------------------------------------------------------------ */
# Parser: Inteli 2024                                                 */
# ------------------------------------------------------------------ */

def parse_2024(fname, source):
    """Sem numeração: blocos separados por linha de '-' repetidos.
    Estrutura: enunciado … 5 opções … '----' … 'Gabarito: X' … 'Solução:' …
    O enunciado da questão k começa após o cabeçalho 'Processo de Admissão'
    que segue a solução da questão k-1."""
    lines = read_lines(fname)
    gab = [i for i, l in enumerate(lines) if l.strip().startswith('Gabarito:')]
    # cabeçalhos de questão (repetem a cada página de questão)
    headers = [i for i, l in enumerate(lines) if 'Processo de Admissão' in l]
    questions = []
    # a capa do documento ('Gabarito / Processo Seletivo / 2024.1' + boas-vindas)
    # ocupa a 1ª página — o enunciado da 1ª questão começa após o 2º header
    # 'Processo de Admissão'
    hdrs_ = [i for i, l in enumerate(lines) if 'Processo de Admissão' in l]
    prev_boundary = hdrs_[1] if len(hdrs_) > 1 else (hdrs_[0] if hdrs_ else 0)
    for k, g in enumerate(gab):
        gval = lines[g].split(':', 1)[1].strip()
        if not gval:
            # 'Gabarito:' vazio: o valor (bold math) às vezes fica na linha
            # imediatamente anterior, entre o separador e o 'Gabarito:'
            sep0 = None
            for i in range(g - 1, max(g - 6, prev_boundary), -1):
                if re.match(r'^-{10,}\s*$', lines[i].strip()):
                    sep0 = i
                    break
            if sep0 is not None:
                for i in range(sep0 + 1, g):
                    if lines[i].strip():
                        gval = lines[i].strip()
                        break
        # opções: 5 linhas não-vazias imediatamente antes do separador
        sep = None
        for i in range(g - 1, max(g - 15, prev_boundary), -1):
            if re.match(r'^-{10,}\s*$', lines[i].strip()):
                sep = i
                break
        if sep is None:
            # sem separador entre o limite anterior e o 'Gabarito:': as
            # opções eram imagens (não há 5 textos antes do gabarito) —
            # a questão não é 100% textual
            questions.append(dict(
                source=source, number=len(questions) + 1,
                statement=clean_md('\n'.join(
                    l for l in lines[prev_boundary:g] if l.strip())),
                options=[], correct=None, solution='',
                skipped_reason='opções_em_imagem'))
            prev_boundary = g + 1
            continue
        opts = []
        j = sep - 1
        while j >= prev_boundary and len(opts) < 5:
            if lines[j].strip():
                opts.append(lines[j].strip())
            j -= 1
        opts = opts[::-1]
        if len(opts) != 5:
            continue
        # enunciado: do limite anterior até a 1ª opção (linha após j)
        stmt_start = prev_boundary
        stmt_lines = lines[stmt_start:j + 1]
        while stmt_lines and not stmt_lines[0].strip():
            stmt_lines.pop(0)
        # solução: 'Solução:' (ou 'Solução' solto, sem dois-pontos, em algumas
        # páginas) até o próximo cabeçalho de questão
        sol = ''
        sol_idx = None
        for i in range(g, min(g + 60, len(lines))):
            if re.match(r'^Solu[çc][ãa]o:?\s*$', lines[i].strip()):
                sol_idx = i
                break
        if sol_idx is not None:
            nxt_gab = gab[k + 1] if k + 1 < len(gab) else len(lines)
            # próximo cabeçalho depois da solução
            nxt_hdr = next((h for h in headers if h > sol_idx), nxt_gab)
            sol_lines = [l for l in lines[sol_idx:nxt_hdr] if l.strip()]
            sol = clean_md('\n'.join(sol_lines))
        correct = letter_for(gval, opts)
        if not correct and sol:
            # gabarito ausente do texto: deriva da solução comentada
            # (mesma heurística do 2025)
            correct = derive_correct_2025(dict(
                statement=clean_md('\n'.join(stmt_lines)),
                options=[(chr(65 + i), o) for i, o in enumerate(opts)],
                solution=sol))
        # gabarito irrecuperável → a resposta era imagem (ex.: matriz
        # desenhada); sem gabarito textual a questão não entra no banco
        skipped = None if correct else 'sem_gabarito_definido'
        questions.append(dict(
            source=source, number=len(questions) + 1,
            statement=clean_md('\n'.join(stmt_lines)),
            options=[(chr(65 + i), o) for i, o in enumerate(opts)],
            correct=correct, solution=sol, skipped_reason=skipped))
        # próximo limite: quando a solução foi localizada, o enunciado
        # seguinte começa após o próximo header 'Processo de Admissão';
        # quando NÃO foi (algumas páginas trazem a resolução sem marcador,
        # logo após o 'Gabarito:'), o texto entre o gabarito e o próximo
        # header É a solução — o enunciado seguinte também começa nele.
        if sol_idx is not None:
            nxt_hdr2 = next((h for h in headers if h > sol_idx), len(lines))
        else:
            nxt_hdr2 = next((h for h in headers if h > g), len(lines))
            # captura a solução sem marcador (texto entre gabarito e header)
            if nxt_hdr2 > g + 1:
                sol = clean_md('\n'.join(
                    l for l in lines[g + 1:nxt_hdr2] if l.strip()))
        prev_boundary = nxt_hdr2 + 1
    return questions

def letter_for(gval, opts):
    """Converte 'Gabarito: 16/02' na letra cujo texto casa; se já for A–E, retorna."""
    if re.match(r'^[A-E]$', gval):
        return gval
    if not gval or len(opts) != 5:
        return None
    gv = normalize_for_dedup(gval)
    if not gv:
        return None
    # candidatos em ordem: igualdade exata, depois contém
    for i, o in enumerate(opts):
        if normalize_for_dedup(o) == gv:
            return chr(65 + i)
    for i, o in enumerate(opts):
        ov = normalize_for_dedup(o)
        if ov and (gv in ov or ov in gv):
            return chr(65 + i)
    # similaridade
    best, bi = 0.0, None
    for i, o in enumerate(opts):
        r = similar(gv, normalize_for_dedup(o))
        if r > best:
            best, bi = r, i
    return chr(65 + bi) if best >= 0.6 else None

# ------------------------------------------------------------------ */
# Parser: Inteli 2025                                                 */
# ------------------------------------------------------------------ */

def parse_2025(fname, source):
    """Sem numeração nem gabarito explícito: 'Solução:' fecha cada questão.
    As 5 últimas linhas não-vazias antes de 'Solução:' são as alternativas;
    o enunciado começa após o último blank-run (>=3) desde a questão anterior.
    A solução vai até o início do enunciado da questão seguinte (o mesmo
    blank-run que abre o enunciado seguinte fecha a solução atual)."""
    lines = read_lines(fname)
    sol = [i for i, l in enumerate(lines) if l.strip().startswith('Solução:')]

    # pré-computa, para cada questão, o início do enunciado (stmt_start) e a
    # 1ª linha das opções — necessários para fechar a solução ANTERIOR no
    # lugar certo.
    bounds = []  # (sol_idx, first_opt, stmt_start)
    for k, s in enumerate(sol):
        lower = sol[k - 1] if k > 0 else 0
        opts = []
        j = s - 1
        while j >= lower and len(opts) < 5:
            if lines[j].strip():
                opts.append(lines[j].strip())
            j -= 1
        first_opt = j + 1
        stmt_start = lower + 1
        blanks = 0
        for i in range(first_opt - 1, lower, -1):
            if not lines[i].strip():
                blanks += 1
            else:
                if blanks >= 3:
                    stmt_start = i + 1
                    break
                blanks = 0
        bounds.append((s, first_opt, stmt_start))

    questions = []
    for k, (s, first_opt, stmt_start) in enumerate(bounds):
        # opções: 5 não-vazias imediatamente antes de Solução:
        opts = []
        j = s - 1
        while j >= 0 and len(opts) < 5 and (k == 0 or j > sol[k - 1]):
            if lines[j].strip():
                opts.append(lines[j].strip())
            j -= 1
        opts = opts[::-1]
        if len(opts) != 5:
            questions.append(dict(source=source, number=k + 1,
                                  statement='', options=[], correct=None,
                                  solution='', skipped_reason='opcoes_malformadas'))
            continue
        stmt_lines = lines[stmt_start:first_opt]
        while stmt_lines and not stmt_lines[0].strip():
            stmt_lines.pop(0)
        # solução: de s até o início do enunciado da questão seguinte
        # (stmt_start da questão k+1); na última, até o fim do arquivo.
        if k + 1 < len(bounds):
            sol_end = bounds[k + 1][2]
        else:
            sol_end = len(lines)
        sol_lines = [l for l in lines[s:sol_end] if l.strip()]
        solution = clean_md('\n'.join(sol_lines))
        questions.append(dict(
            source=source, number=k + 1,
            statement=clean_md('\n'.join(stmt_lines)),
            options=[(chr(65 + i), o) for i, o in enumerate(opts)],
            correct=None, solution=solution, skipped_reason=None))
    return questions

def parse_ptbr_numbers(text):
    """Extrai números em formato pt-BR ('1.250' → 1250, '8,75' → 8.75),
    com multiplicadores de unidade ('mil' → ×1e3, 'milhões' → ×1e6, '%' → flag)."""
    text = text.translate(_MATH_DIGITS)
    out = []
    for m in re.finditer(r'(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?|(\d+),(\d+)', text):
        if m.group(1):
            intpart = m.group(1).replace('.', '')
            frac = m.group(2) or ''
        else:
            intpart, frac = m.group(3), m.group(4)
        try:
            val = float(intpart + ('.' + frac if frac else ''))
        except ValueError:
            continue
        tail = text[m.end():m.end() + 12].lower()
        mult = 1.0
        if re.match(r'\s*milh[oõ]es', tail):
            mult = 1e6
        elif re.match(r'\s*mil\b', tail):
            mult = 1e3
        out.append(val * mult)
    return out

_NUM_WORDS = {
    'zero': 0, 'um': 1, 'uma': 1, 'dois': 2, 'duas': 2, 'três': 3, 'tres': 3,
    'quatro': 4, 'cinco': 5, 'seis': 6, 'sete': 7, 'oito': 8, 'nove': 9,
    'dez': 10, 'onze': 11, 'doze': 12, 'meio': 0.5, 'metade': 0.5, 'dobro': 2,
}

def parse_extenso_numbers(text):
    """Extrai números por extenso ('três anos e meio' → [3.5])."""
    vals = []
    toks = re.findall(r'[a-zà-ÿ]+', strip_accents(text.lower()))
    i = 0
    while i < len(toks):
        if toks[i] in _NUM_WORDS:
            v = _NUM_WORDS[toks[i]]
            if (i + 2 < len(toks) and toks[i + 1] == 'e'
                    and toks[i + 2] in ('meio', 'metade')):
                v += 0.5
                i += 3
            else:
                i += 1
            vals.append(v)
        else:
            i += 1
    return vals

def derive_correct_2025(q):
    """2025 não marca a alternativa correta: deriva da solução comentada.
    Estratégia: (1) casa o valor numérico da opção (pt-BR, com 'mil'/'milhões')
    com os números da solução — com peso extra para o ÚLTIMO número calculado,
    que costuma ser a resposta final; (2) texto literal na solução; (3) similaridade."""
    sol = q['solution']
    sol_norm = normalize_for_dedup(sol)
    sol_nums = parse_ptbr_numbers(sol)
    # versões candidatas de cada número da solução: valor, valor×1e3, valor×1e6
    # e as divisões (a opção traz unidade 'mil'/'milhões' que a solução às
    # vezes omite, ou vice-versa)
    sol_variants = set()
    for sv in sol_nums:
        sol_variants.add(round(sv, 4))
        sol_variants.add(round(sv * 1e3, 4))
        sol_variants.add(round(sv * 1e6, 4))
        sol_variants.add(round(sv / 1e3, 4))
        sol_variants.add(round(sv / 1e6, 4))
    last_num = sol_nums[-1] if sol_nums else None
    best, bi = 0.0, None
    for i, (k, t) in enumerate(q['options']):
        r = 0.0
        ov = normalize_for_dedup(t)
        # 1) valor numérico da opção presente na solução (tolerância 0,5%,
        #    comparando também com variantes de escala mil/milhões)
        t_nums = parse_ptbr_numbers(t)
        # respostas por extenso ('três anos e meio') vs último número da
        # solução ('t > 3,418'): casa o menor inteiro >= valor da solução
        t_ext = parse_extenso_numbers(t)
        if t_ext and last_num is not None:
            for tv in t_ext:
                if abs(tv - last_num) <= 0.75:
                    r += 0.9
                    break
        if t_nums and sol_nums:
            for tv in t_nums:
                for sv in sol_variants:
                    if sv != 0 and abs(tv - sv) / max(abs(tv), abs(sv)) < 0.005:
                        r += 0.6
                        # resposta final da solução (último número) → reforço
                        if last_num is not None:
                            for lv in (last_num, last_num * 1e3, last_num * 1e6,
                                       last_num / 1e3, last_num / 1e6):
                                if abs(tv - lv) / max(abs(tv), abs(lv), 1) < 0.005:
                                    r += 0.6
                                    break
                        break
        # 2) opção citada literalmente na solução
        if len(ov) >= 3 and ov in sol_norm:
            r += 0.5
        # 3) similaridade textual (para opções descritivas)
        r += 0.5 * similar(ov, sol_norm)
        if r > best:
            best, bi = r, i
    return chr(65 + bi) if bi is not None and best >= 0.5 else None

# ------------------------------------------------------------------ */
# Parser: simulados 1–8 (tabelas de gabarito)                         */
# ------------------------------------------------------------------ */

def parse_simulado_gabarito(fname, simulado_num):
    """Extrai a tabela 'Nº Resposta Tema Bloco' do PDF→txt do simulado.
    Retorna lista de (n, letra, cap_num, bloco)."""
    lines = read_lines(fname)
    rows = []
    in_gab = False
    for l in lines:
        s = l.strip()
        if s.startswith('Gabarito —'):
            in_gab = True
            continue
        if in_gab:
            if s.startswith('Como ler'):
                break
            m = re.match(r'^(\d+)\s+([A-E])\s+(\d+)?\s*CAP (\d+)', s)
            if m:
                n = int(m.group(1))
                letter = m.group(2)
                # 2024/2025-style: sem bloco numérico → CAP direto
                cap = int(m.group(4))
                rows.append((n, letter, cap, None))
                continue
            m = re.match(r'^(\d+)\s+([A-E])\s*CAP (\d+)', s)
            if m:
                rows.append((int(m.group(1)), m.group(2), int(m.group(3)), None))
    return rows

# ------------------------------------------------------------------ */
# Deduplicação                                                        */
# ------------------------------------------------------------------ */

def dedup(questions):
    """Mantém a 1ª ocorrência (prova oficial mais antiga como origem);
    registra duplicatas das provas subsequentes e dos simulados.
    Quando a duplicata traz solução/gabarito que a original não tem, faz
    merge (a original herda) antes de descartá-la."""
    kept = []
    # índice: prefixo de 40 chars da chave -> questões mantidas com esse prefixo
    prefix_index = defaultdict(list)
    for q in questions:
        if q.get('skipped_reason'):
            kept.append(q)
            continue
        key = normalize_for_dedup(q['statement'])
        if len(key) < 30:
            q['skipped_reason'] = 'enunciado_curto'
            kept.append(q)
            continue
        dup_of = None
        # candidatos: mesma chave exata ou prefixo inicial parecido
        for k in kept:
            if k.get('skipped_reason') or 'external_code' not in k:
                continue
            kkey = k['_dedup_key']
            if key == kkey:
                dup_of = k
                break
            if not (0.75 <= len(key) / max(len(kkey), 1) <= 1.33):
                continue
            # pré-filtro rápido: 24 chars iniciais e finais
            if (key[:24] != kkey[:24] and key[-24:] != kkey[-24:]
                    and abs(len(key) - len(kkey)) > 0.2 * max(len(key), len(kkey))):
                continue
            if similar(key, kkey) >= 0.90:
                dup_of = k
                break
        if dup_of is not None:
            # merge: a original herda solução/gabarito da duplicata se não os tem
            if not (dup_of.get('solution') or '').strip() and (q.get('solution') or '').strip():
                dup_of['solution'] = q['solution']
            if not dup_of.get('correct') and q.get('correct'):
                dup_of['correct'] = q['correct']
                dup_of.pop('skipped_reason', None)  # caso 'sem_gabarito_definido'
            dup_of['duplicates_from'].append(q['source_id'])
            q['skipped_reason'] = f"duplicada_de:{dup_of['external_code']}"
        else:
            q['external_code'] = q['source_id']
            q['_dedup_key'] = key
            q['duplicates_from'] = []
            prefix_index[key[:40]].append(q)
        kept.append(q)
    # limpa chave interna
    for q in kept:
        q.pop('_dedup_key', None)
    return kept

# ------------------------------------------------------------------ */
# Pipeline principal                                                  */
# ------------------------------------------------------------------ */

def main():
    report = {
        'sources': {},
        'totals': {},
        'discarded_by_figure': [],
        'discarded_other': [],
        'duplicates': [],
        'topic_distribution': {},
        'difficulty_distribution': {},
        'per_block': {},
    }

    all_questions = []
    seq = 0

    def sid(prefix, n, sect=None):
        s = f'-{sect}' if sect else ''
        return f'{prefix}{s}-Q{n:02d}'

    # ---- Provas 2022.1 / 2022.2 / 2023: Inteli-2022.1.txt contém as TRÊS
    # embutidas, separadas pelos cabeçalhos "PROCESSO SELETIVO … <ano>".
    # A 2022.2 embutida vem SEM solução; o arquivo individual
    # Inteli-2022.2.txt é a mesma prova COM soluções completas — processado
    # em seguida como fonte preferida (a embutida cai como duplicata e a
    # solução é herdada por merge).
    lines_2022 = read_lines('Inteli-2022.1.txt')
    sections = split_exam_sections(lines_2022)
    SRC_PREFIX = {'2022.1': 'INTELI-2022-1', '2022.2': 'INTELI-2022-2', '2023': 'INTELI-2023'}
    for year in ('2022.1', '2022.2', '2023'):
        if year not in sections:
            report['sources'][f'Inteli-{year}'] = {'total': 0, 'nota': 'seção não encontrada no arquivo'}
            continue
        qs = parse_2022('Inteli-2022.1.txt', f'Inteli-{year}', sections[year])
        for q in qs:
            q['source_id'] = sid(SRC_PREFIX[year], q['number'], q.get('section_prefix'))
        report['sources'][f'Inteli-{year}'] = {'total': len(qs)}
        all_questions += qs

    # ---- 2022.2 com soluções completas (arquivo individual) ----
    qs = parse_2022('Inteli-2022.2.txt', 'Inteli-2022.2')
    for q in qs:
        q['source_id'] = sid('INTELI-2022-2-FULL', q['number'], q.get('section_prefix'))
    report['sources']['Inteli-2022.2 (gabarito comentado)'] = {'total': len(qs)}
    all_questions += qs

    # ---- 2024 (~54 questões) ----
    qs = parse_2024('Inteli-2024.txt', 'Inteli-2024')
    for q in qs:
        q['source_id'] = sid('INTELI-2024', q['number'])
    report['sources']['Inteli-2024'] = {'total': len(qs)}
    all_questions += qs

    # ---- 2025 (~62 questões) ----
    qs = parse_2025('Inteli-2025.txt', 'Inteli-2025')
    for q in qs:
        q['source_id'] = sid('INTELI-2025', q['number'])
    report['sources']['Inteli-2025'] = {'total': len(qs)}
    all_questions += qs

    # 2025: deriva o gabarito a partir da solução
    derived, underived = 0, 0
    for q in all_questions:
        if q['source'] == 'Inteli-2025' and not q.get('skipped_reason'):
            c = derive_correct_2025(q)
            if c:
                q['correct'] = c
                derived += 1
            else:
                underived += 1
    report['sources']['Inteli-2025']['gabarito_derivado'] = derived
    report['sources']['Inteli-2025']['gabarito_indefinido'] = underived

    # ---- Simulados 1–8: tabelas de gabarito (evidência de duplicação) ----
    simulado_rows = {}
    for n in range(1, 9):
        fname = f'Inteli-Simulado-{n}-{"20" if n <= 3 else "24"}-Questoes.txt'
        rows = parse_simulado_gabarito(fname, n)
        simulado_rows[n] = rows
        report['sources'][f'Simulado {n}'] = {
            'total': len(rows),
            'nota': 'PDF de imagem: enunciados não extraíveis; questões são recortes das provas oficiais (contabilizadas como duplicatas temáticas).',
        }

    # ---- Deduplicação ----
    all_questions = dedup(all_questions)

    # ---- Filtro anti-figura + montagem do banco ----
    bank = []
    for q in all_questions:
        if q.get('skipped_reason'):
            reason = q['skipped_reason']
            if reason.startswith('duplicada_de:'):
                report['duplicates'].append({'code': q['source_id'], 'of': reason.split(':', 1)[1]})
            elif reason == 'opções_em_imagem' or reason == 'opcoes_malformadas':
                report['discarded_by_figure'].append({'code': q['source_id'], 'reason': reason})
            else:
                report['discarded_other'].append({'code': q['source_id'], 'reason': reason})
            continue
        if not q.get('correct'):
            report['discarded_other'].append({'code': q['source_id'], 'reason': 'sem_gabarito_definido'})
            continue
        opts_text = ' '.join(t for _, t in q['options'])
        # alternativas vazias = conteúdo era imagem → questão não 100% textual
        if any(not t.strip() for _, t in q['options']):
            report['discarded_by_figure'].append({'code': q['source_id'], 'reason': 'alternativa_vazia_imagem'})
            continue
        # alternativas degeneradas (glifo de fonte '.'/'\uf0xx' sozinho) → a
        # alternativa original era imagem/fórmula não extraída
        if any(re.fullmatch(r'[.\uF000-\uF8FF·•\-–—]+', t.strip()) for _, t in q['options']):
            report['discarded_by_figure'].append({'code': q['source_id'], 'reason': 'alternativa_degenerada_imagem'})
            continue
        # alternativas textuais duplicadas → o OCR colapsou frações/fórmulas das
        # opções (ex.: '7/√7' virou '7'); a alternativa real não é recuperável
        opt_norms = [normalize_for_dedup(t) for _, t in q['options']]
        if len(set(opt_norms)) < len(opt_norms):
            report['discarded_other'].append({'code': q['source_id'], 'reason': 'opções_duplicadas_ocr'})
            continue
        if depends_on_figure(q['statement'], opts_text, q.get('solution', '')):
            report['discarded_by_figure'].append({'code': q['source_id'], 'reason': 'dependencia_de_figura'})
            continue
        # classificação
        tags, primary_cap = classify_topics(q['statement'], opts_text, q.get('solution', ''))
        cap_num = primary_cap  # classify_topics já devolve o número do CAP (int) ou None
        extra = detect_extra_hard(q['statement'], opts_text, q.get('solution', ''))
        diff = difficulty_for(cap_num, extra)
        # escada interna: CAPs mais altos dentro da faixa sobem meio degrau
        if cap_num and not extra:
            if cap_num <= 6 and cap_num >= 5:
                diff = 'media'
            elif 7 <= cap_num <= 12 and cap_num >= 10:
                diff = 'dificil' if cap_num >= 11 else diff
        entry = {
            'external_code': q['external_code'],
            'source': q['source'],
            'statement_md': q['statement'],
            'options': [{'key': k, 'text_md': t} for k, t in q['options']],
            'correct_option': q['correct'],
            'solution_md': q.get('solution', '') or None,
            'topic_tags': tags,
            'primary_cap': f'CAP {primary_cap}' if primary_cap else 'SUPLEMENTO',
            'difficulty_tag': diff,
            'duplicates_from': q.get('duplicates_from', []),
        }
        bank.append(entry)

    # ---- Distribuições ----
    topic_dist = Counter()
    diff_dist = Counter()
    for e in bank:
        for t in e['topic_tags']:
            topic_dist[t] += 1
        diff_dist[e['difficulty_tag']] += 1
    report['topic_distribution'] = dict(sorted(topic_dist.items()))
    report['difficulty_distribution'] = dict(diff_dist)
    report['totals'] = {
        'extraidas': len(all_questions),
        'catalogadas': len(bank),
        'descartadas_por_figura': len(report['discarded_by_figure']),
        'descartadas_outras': len(report['discarded_other']),
        'duplicatas_removidas': len(report['duplicates']),
    }

    # ---- Escrita do question-bank.json ----
    os.makedirs(os.path.dirname(OUT_QUESTIONS), exist_ok=True)
    with open(OUT_QUESTIONS, 'w', encoding='utf-8') as f:
        json.dump(bank, f, ensure_ascii=False, indent=2)

    # ---- 5 Simulados Oficiais (24q: 8+6+6+4) ----
    exams = build_official_exams(bank, simulado_rows)
    os.makedirs(OUT_EXAMS_DIR, exist_ok=True)
    for ex in exams:
        path = os.path.join(OUT_EXAMS_DIR, f"{ex['slug']}.json")
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(ex, f, ensure_ascii=False, indent=2)

    # ---- Relatório ----
    os.makedirs(os.path.dirname(OUT_REPORT), exist_ok=True)
    report['official_exams'] = [
        {'slug': ex['slug'], 'questions': len(ex['questions']),
         'blocks': {str(b): sum(1 for q in ex['questions'] if q['block_number'] == b) for b in (1, 2, 3, 4)}}
        for ex in exams
    ]
    with open(OUT_REPORT, 'w', encoding='utf-8') as f:
        json.dump(report, f, ensure_ascii=False, indent=2)

    # ---- Resumo no stdout ----
    print(json.dumps(report['totals'], ensure_ascii=False, indent=2))
    print('\nDistribuição por dificuldade:', dict(diff_dist))
    print('\nDistribuição por tema (top):')
    for t, c in sorted(topic_dist.items(), key=lambda kv: -kv[1]):
        print(f'  {t}: {c}')
    print('\nSimulados oficiais gerados:')
    for ex in exams:
        print(f"  {ex['slug']}: {len(ex['questions'])} questões")

# ------------------------------------------------------------------ */
# Montagem dos 5 Simulados Oficiais (formato Edital 2027)             */
# ------------------------------------------------------------------ */

BLOCK_CAPS = {1: (1, 6), 2: (7, 12), 3: (13, 18), 4: (13, 18)}
BLOCK_COUNTS = {1: 8, 2: 6, 3: 6, 4: 4}
# Escada de dificuldade por bloco (Edital 2027): sobe de bloco em bloco.
BLOCK_DIFF_LADDER = {
    1: ['facil', 'facil', 'facil', 'facil', 'facil', 'media', 'media', 'media'],
    2: ['facil', 'media', 'media', 'media', 'dificil', 'dificil'],
    3: ['media', 'dificil', 'dificil', 'dificil', 'extra_dificil', 'extra_dificil'],
    4: ['dificil', 'extra_dificil', 'extra_dificil', 'extra_dificil'],
}

def cap_num_of(entry):
    if entry['primary_cap'] == 'SUPLEMENTO':
        return None
    return int(re.match(r'^CAP (\d+)$', entry['primary_cap']).group(1))

def build_official_exams(bank, simulado_rows):
    """5 simulados de 24 questões (8+6+6+4), 100% textuais, com escada
    facil→media→dificil→extra_dificil e cobertura temática dos CAPs.
    Bloco 4 puxa prioritariamente marcadores extra_dificil (Bayes/Markov/etc.)."""
    import random
    rng = random.Random(20271218)  # PROVA 18/10 — reprodutível

    used = set()          # external_codes já usados em qualquer simulado
    exams = []
    # pré-indexa o banco por cap_num para evitar varreduras repetidas
    for exam_idx in range(1, 6):
        questions = []
        hard_used_this_exam = 0  # dificil+extra_dificil já alocadas nesta prova
        for block in (1, 2, 3, 4):
            ladder = BLOCK_DIFF_LADDER[block]
            want = Counter(ladder)
            lo, hi = BLOCK_CAPS[block]
            picked = []
            picked_ids = set()

            def pool_for(diff=None, relax_diff=False):
                out = []
                for e in bank:
                    if e['external_code'] in used or e['external_code'] in picked_ids:
                        continue
                    if block in (3, 4):
                        # Blocos 3/4: CAP 13–18 primeiro; fallback CAP 7–12
                        # (pool de CAPs altos é escasso nas provas oficiais).
                        # Questões extra_dificil de CAP baixo (Bayes/Markov, ex.:
                        # matriz de transição de audiência classificada sob
                        # CAP 1/10) também pertencem ao topo da escada.
                        c = cap_num_of(e)
                        high_topic = c is not None and c >= 7
                        if not high_topic and e['difficulty_tag'] != 'extra_dificil':
                            continue
                    else:
                        c = cap_num_of(e)
                        if c is None or not (lo <= c <= hi):
                            continue
                    if not relax_diff and diff is not None and e['difficulty_tag'] != diff:
                        continue
                    out.append(e)
                # ordena por afinidade temática do bloco (CAP alto primeiro)
                out.sort(key=lambda e: -(cap_num_of(e) or 0))
                return out

            # 1ª passada: dificuldade exata da escada — com quota ACUMULADA
            # por exame para não esgotar as difíceis antes da 5ª prova
            # (41 questões difíceis/extra no acervo ÷ 5 provas ≈ 8 por prova)
            remaining_exams = 6 - exam_idx
            avail_hard = sum(1 for e in bank
                             if e['difficulty_tag'] in ('dificil', 'extra_dificil')
                             and e['external_code'] not in used
                             and e['external_code'] not in picked_ids)
            hard_budget_left = avail_hard // max(remaining_exams, 1) - hard_used_this_exam
            for diff, count in want.items():
                pool = pool_for(diff)
                rng.shuffle(pool)
                if diff in ('dificil', 'extra_dificil'):
                    count = min(count, max(hard_budget_left, 0))
                    hard_budget_left -= count
                for e in pool[:count]:
                    picked.append(e)
                    picked_ids.add(e['external_code'])
                    if diff in ('dificil', 'extra_dificil'):
                        hard_used_this_exam += 1
            # 2ª passada: relaxa dificuldade, mantendo o tema do bloco
            # (respeita o mesmo budget de difíceis da 1ª passada)
            if len(picked) < BLOCK_COUNTS[block]:
                pool = pool_for(relax_diff=True)
                # ordena pela distância à escada ideal do bloco
                target = max(want, key=lambda d: DIFF_ORDER[d])
                pool.sort(key=lambda e: abs(DIFF_ORDER[e['difficulty_tag']] - DIFF_ORDER[target]))
                for e in pool:
                    if len(picked) >= BLOCK_COUNTS[block]:
                        break
                    if (e['difficulty_tag'] in ('dificil', 'extra_dificil')
                            and hard_budget_left <= 0):
                        continue
                    picked.append(e)
                    picked_ids.add(e['external_code'])
                    if e['difficulty_tag'] in ('dificil', 'extra_dificil'):
                        hard_budget_left -= 1
                        hard_used_this_exam += 1
            # 3ª passada: qualquer questão textual restante (fallback final),
            # priorizando (a) proximidade da dificuldade-alvo do bloco e
            # (b) CAPs altos para os blocos 3/4 (o pool CAP 13–18 é escasso:
            # 5 provas × 10 questões altas > questões disponíveis)
            if len(picked) < BLOCK_COUNTS[block]:
                target = max(want, key=lambda d: DIFF_ORDER[d])
                rest = [e for e in bank
                        if e['external_code'] not in used
                        and e['external_code'] not in picked_ids]
                rest.sort(key=lambda e: (
                    abs(DIFF_ORDER[e['difficulty_tag']] - DIFF_ORDER[target]),
                    -(cap_num_of(e) or 0)))
                for e in rest:
                    if len(picked) >= BLOCK_COUNTS[block]:
                        break
                    picked.append(e)
                    picked_ids.add(e['external_code'])
            # compromete a seleção do bloco
            committed = []
            for e in picked:
                if len(committed) >= BLOCK_COUNTS[block]:
                    break
                if e['external_code'] in used:
                    continue  # já usada em outro exame/bloco
                used.add(e['external_code'])
                committed.append(e)
            # se o guard pulou algo e faltou, completa com o que sobrar
            while len(committed) < BLOCK_COUNTS[block]:
                rest = [e for e in bank if e['external_code'] not in used]
                if not rest:
                    break
                e = rest[0]
                used.add(e['external_code'])
                committed.append(e)
            for e in committed:
                questions.append((block, e))
        # ordena dentro do exame: bloco, depois escada de dificuldade
        questions.sort(key=lambda be: (be[0], DIFF_ORDER[be[1]['difficulty_tag']]))
        exam_questions = []
        for i, (block, e) in enumerate(questions, start=1):
            exam_questions.append({
                'external_code': e['external_code'],
                'chapter_code': e['primary_cap'] if e['primary_cap'] in CHAPTERS else None,
                'block_number': block,
                'difficulty_tag': DIFF_TO_SEED.get(e['difficulty_tag']),
                'tags': e['topic_tags'],
                'statement_md': e['statement_md'],
                'options': e['options'],
                'correct_option': e['correct_option'],
                'solution_md': e['solution_md'],
            })
        exams.append({
            'slug': f'simulado-oficial-{exam_idx}',
            'title': f'Simulado Oficial {exam_idx} — Formato Edital 2027 (24 questões · 4 blocos)',
            'exam_type': 'simulado',
            'mode': 'official',
            'allow_discard': True,
            'duration_minutes': 90,
            'questions': exam_questions,
        })
    return exams

# difficulty_tag do banco (com extra_dificil) → enum do seed (sem extra)
DIFF_TO_SEED = {'facil': 'facil', 'media': 'medio', 'dificil': 'dificil', 'extra_dificil': 'muito_dificil'}

if __name__ == '__main__':
    main()
