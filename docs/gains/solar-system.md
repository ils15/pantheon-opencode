# The Solar System in 3D

From a request for an animated 3D website, Pantheon planned, built and tested an interactive Solar System. The user approved the initial plan and asked for more realistic maps after the first delivery.

![Desktop view of the Solar System with orbits and scene controls](../assets/solar-system/desktop-hero.webp)

## From request to plan

The user asked for a modern Solar System website with `/pantheon-teamwork`. Pantheon made a seven-task Deepwork plan with acceptance criteria for the scene, controls, Portuguese content, accessibility and browser tests. The user approved the plan before implementation began. [Original request](https://github.com/ils15/sistema-solar-3d/blob/main/docs/prompts/01-comando-inicial.md) · [Approved plan](https://github.com/ils15/sistema-solar-3d/blob/main/docs/pantheon/deepwork/PLAN.md)

## How Pantheon divided the work

Zeus set up the Vite project and defined the planetary data and the contract between the interface and the Three.js scene. With that foundation in place, Zeus wrote four briefs, each with a goal, file ownership and acceptance criteria.

| Workstream | What it delivered |
|---|---|
| 3D scene | Sun, eight planets, orbits, rings, moons and a camera that focuses on each world |
| Design and CSS | Responsive layout, visible focus and reduced-motion support |
| Interface | Simulation controls, guided tour, details panel and filterable catalog |
| Tests and documentation | Playwright checks, screenshots and instructions for running the site |

On this run, Zeus implemented the workstreams in isolated branches, and Themis reviewed each one before integration. The briefs show how to turn a broad request into work that is ready to delegate. [Work briefs](https://github.com/ils15/sistema-solar-3d/tree/main/docs/prompts) · [Teamwork guide](../guides/teamwork.md)

## Integration and finishing touches

Pantheon integrated the reviewed branches, checked navigation and ran the site in a browser. At the user's request, it brought in Solar System Scope maps as WebP files, added a cloud layer to Earth and applied a radial texture to Saturn’s rings. The generated textures remain available if a map fails to load.

![Before and after replacing generated textures with real maps of the Solar System](../assets/solar-system/antes-depois.webp)

*Maps by [Solar System Scope](https://www.solarsystemscope.com/textures/), resized and converted to WebP under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the [individual credits](https://github.com/ils15/sistema-solar-3d/blob/main/src/assets/textures/CREDITS.md).*

## The result

The site includes a navigable 3D scene, a guided tour, a filterable catalog, and a comparison of sizes and distances. Deepwork recorded **7 of 7 tasks complete**, and the final browser run reported **70 of 70 checks passed** on desktop, mobile and with reduced motion. [Project repository](https://github.com/ils15/sistema-solar-3d) · [Screenshots](https://github.com/ils15/sistema-solar-3d/tree/main/docs/evidence/screenshots)

```bash
git clone https://github.com/ils15/sistema-solar-3d.git
cd sistema-solar-3d
npm ci
npm run dev
```
