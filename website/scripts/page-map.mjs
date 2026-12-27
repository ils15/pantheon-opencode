/**
 * The wiki's table of contents, and the only list of what gets published.
 *
 * `slug` is the address of the page and also its file: docs/<slug>.md in
 * English and docs/pt-BR/<slug>.md in Portuguese. A page whose files do not
 * exist yet is left out of the site; WIKI_PREVIEW=1 lists it greyed out.
 */
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DOCS = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs')

export const PAGE_MAP = [
  {
    en: 'Start here',
    pt: 'Comece aqui',
    pages: [
      ['start/what-is-pantheon', 'What Pantheon is', 'O que é o Pantheon'],
      ['start/install', 'Install', 'Instalar'],
      ['start/first-task', 'Your first task', 'Sua primeira tarefa'],
      ['start/first-project', 'A whole project', 'Um projeto inteiro'],
    ],
  },
  {
    en: 'How it works',
    pt: 'Como funciona',
    pages: [
      ['concepts/request-path', 'The path of a request', 'O caminho de um pedido'],
      ['concepts/agents', 'The eight agents', 'Os oito agentes'],
      ['concepts/limits', 'Limits and approvals', 'Limites e aprovações'],
      ['concepts/steps', 'Steps and proof', 'Etapas e provas'],
      ['concepts/parallel', 'Work in parallel', 'Trabalho em paralelo'],
      ['concepts/memory', 'Memory', 'Memória'],
    ],
  },
  {
    en: 'Guides',
    pt: 'Guias',
    pages: [
      ['guides/small-change', 'A small change', 'Uma mudança pequena'],
      ['guides/big-project', 'A project in phases', 'Um projeto em fases'],
      ['guides/council', 'Decide with the council', 'Decidir com o conselho'],
      ['guides/teamwork', 'Put a team on it', 'Trabalhar em equipe'],
      ['guides/review', 'Ask for a review', 'Pedir uma revisão'],
      ['guides/images', 'Work from images', 'Trabalhar com imagens'],
      ['guides/own-agents', 'Create your own agent', 'Criar seu próprio agente'],
      ['guides/models-and-cost', 'Models and cost', 'Modelos e custo'],
      ['guides/other-agents', 'Use it from another agent', 'Usar a partir de outro agente'],
    ],
  },
  {
    en: 'Screens',
    pt: 'Telas',
    pages: [
      ['screens/terminal', 'Terminal', 'Terminal'],
      ['screens/desktop', 'Desktop', 'Desktop'],
      ['screens/documents', 'Documents', 'Documentos'],
      ['screens/settings', 'Settings', 'Ajustes'],
    ],
  },
  {
    en: 'What you gain',
    pt: 'O que você ganha',
    pages: [
      ['gains/measured', 'Measured results', 'Resultados medidos'],
      ['gains/examples', 'Real jobs', 'Trabalhos de verdade'],
      ['gains/bakery', 'A bakery, from zero', 'Uma padaria do zero'],
      ['gains/solar-system', 'The Solar System in 3D', 'Sistema Solar em 3D'],
      ['gains/compare', 'With and without Pantheon', 'Com e sem o Pantheon'],
    ],
  },
  {
    en: 'Reference',
    pt: 'Referência',
    pages: [
      ['reference/agents', 'Agents and permissions', 'Agentes e permissões'],
      ['reference/commands', 'Commands and keys', 'Comandos e teclas'],
      ['reference/skills', 'Skills', 'Skills'],
      ['reference/tools', 'Tools', 'Ferramentas'],
      ['reference/messages', 'Notices and refusals', 'Avisos e recusas'],
      ['reference/environment', 'Environment variables', 'Variáveis de ambiente'],
      ['reference/files', 'Files it writes', 'Arquivos que ele grava'],
      ['reference/compatibility', 'Compatibility', 'Compatibilidade'],
    ],
  },
  {
    en: 'Help',
    pt: 'Ajuda',
    pages: [
      ['help/questions', 'Frequent questions', 'Perguntas frequentes'],
      ['help/privacy', 'What leaves your computer', 'O que sai do seu computador'],
      ['help/upgrade', 'Upgrade', 'Atualizar'],
      ['help/problems', 'Common problems', 'Problemas comuns'],
      ['help/glossary', 'Glossary', 'Glossário'],
      ['help/whats-new', 'What’s new', 'Novidades'],
    ],
  },
]

/** The English and Portuguese source files of a page. */
export const sources = (slug) => ({
  en: join(DOCS, `${slug}.md`),
  pt: join(DOCS, 'pt-BR', `${slug}.md`),
})

const written = (slug) => Object.values(sources(slug)).every((file) => existsSync(file))

/**
 * Every published page, in reading order. Only for scripts that run from this
 * file: Astro bundles it with the pages, where DOCS points at nothing. A page
 * reads the list from src/data/facts.json.
 */
export const publishedSlugs = () =>
  PAGE_MAP.flatMap((section) => section.pages.map(([slug]) => slug)).filter(written)

export function sidebar({ preview = false } = {}) {
  return PAGE_MAP.map((section) => ({
    label: section.en,
    translations: { 'pt-BR': section.pt },
    items: section.pages
      .filter(([slug]) => preview || written(slug))
      .map(([slug, en, pt]) =>
        written(slug)
          ? { slug, label: en, translations: { 'pt-BR': pt } }
          : {
              link: '#',
              label: en,
              translations: { 'pt-BR': pt },
              attrs: { 'data-unwritten': '', 'aria-disabled': 'true' },
            },
      ),
  })).filter((section) => section.items.length > 0)
}
