# The Solar System in 3D

A one-line request became a site in Portuguese with eight orbiting planets, a guided tour and a panel for exploring each world. Pantheon refused all four calls to the team. How did the site get built?

![Desktop view of the Solar System with orbits and scene controls](../assets/solar-system/desktop-hero.webp)

## From request to plan

The [original request](https://github.com/ils15/sistema-solar-3d/blob/main/docs/prompts/01-comando-inicial.md) used [teamwork](../guides/teamwork.md). To try it, paste this into OpenCode:

```text
/pantheon-teamwork Create a folder and build a modern, animated 3D website about the Solar System.
```

The user approved a [seven-task plan](https://github.com/ils15/sistema-solar-3d/blob/main/docs/pantheon/deepwork/PLAN.md) before work began. The first task defined the data and how the interface would control the Three.js scene. Four parts could then proceed independently — the 3D scene, styling, interactions, and tests with documentation. The last two tasks brought the work together and checked the result.

## Why the team stopped

The conversation started with `build` in OpenCode 2.3.0. Pantheon **2.13.1** returned `delegation_denied` on all four attempts. The lead agent did all four parts in separate working copies. `@themis` still reviewed them independently.

[2.13.2](../help/whats-new.md) fixes that refusal. Now `build` can call the team and `/pantheon-teamwork` hands the conversation to `@zeus`. The screenshots and results on this page come from the original run.

## What the review caught

- **The camera cut off Neptune.** Everything fit when the page opened, but seconds later part of the orbit slipped out of view. The fix accounted for the full orbit when calculating camera distance.
- **A click ended the tour.** Picking another planet in the scene stopped the tour. It now continues from the selected planet.

The [review log](https://github.com/ils15/sistema-solar-3d/blob/main/docs/pantheon/evidence/board-solar-system-3d.ndjson) records the blockers, fixes and approvals before the parts were merged.

## The last request

The user asked for [more realistic textures](https://github.com/ils15/sistema-solar-3d/blob/main/docs/prompts/08-texturas-realistas.md). The site now loads local maps, with clouds over Earth and detail in Saturn’s rings. If a map fails to load, the original generated texture is still available.

![Before and after replacing generated textures with real maps of the Solar System](../assets/solar-system/antes-depois.webp)

*Maps by [Solar System Scope](https://www.solarsystemscope.com/textures/), resized and converted to WebP under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the [individual credits](https://github.com/ils15/sistema-solar-3d/blob/main/src/assets/textures/CREDITS.md).*

## Check the result

The [case study](https://github.com/ils15/sistema-solar-3d/blob/main/docs/ESTUDO-DE-CASO-PANTHEON.md) reports **70 of 70 checks passed** across desktop, mobile and reduced motion. Compare the [screenshots for each screen size](https://github.com/ils15/sistema-solar-3d/tree/main/docs/evidence/screenshots) or run the [project](https://github.com/ils15/sistema-solar-3d) locally.

```bash
git clone https://github.com/ils15/sistema-solar-3d.git
cd sistema-solar-3d
npm ci
npm run dev
```
