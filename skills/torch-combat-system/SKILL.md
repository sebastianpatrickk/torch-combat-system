---
name: torch-combat-system
description: Project-specific rules for the Torch combat system demo built with Phaser, React, TypeScript, and Vite. Use when working in this repository on combat features, refactors, UI implementation, or architecture decisions, especially when translating a provided UI image or wireframe into a faithful layout and when choosing how to structure code for readability and maintainability.
---

# Torch Combat System

## Core Rules

- Write clean and maintainable code.
- Do not add comments unless the user explicitly asks for them.
- Split code into small, readable components and modules.
- Prefer explicit names that fit combat systems and game UI.

## Project Stack

- Use Phaser for combat presentation, battle flow, animation, and canvas-driven interactions.
- Use React with TypeScript and Vite for app structure, UI composition, and integration around the Phaser runtime.
- Keep React UI concerns and Phaser gameplay concerns clearly separated.
- Use `pnpm` for package installation, script execution, and dependency management in this project.

## Implementation Bias

- Treat this project as a combat system demo for the user's game.
- Prefer structures that support combat actions, turn order, targeting, health and resource bars, combat logs, ability panels, and battle feedback.
- Preserve existing repo patterns unless the user asks for a broader redesign.

## UI Image Work

- Treat any user-provided UI image or wireframe as the layout contract.
- Match the image layout as closely as practical, including spacing, alignment, grouping, proportions, and hierarchy.
- Implement the structure faithfully before introducing stylistic interpretation.
- Ask only when the image leaves a blocking ambiguity.

## UI Styling Rules

- Use Tailwind CSS for UI layout work.
- Do not add decorative styling unless the user explicitly asks for it.
- Build screens from bordered cards and simple UI elements with white backgrounds and black borders.
- Prefer layout accuracy and readable structure over visual polish.

## Documentation Workflow

- Use Context7 by default when reading documentation for Phaser, React, TypeScript, Vite, or related libraries used by the project.
- Fall back to official docs only when Context7 is unavailable or insufficient.
