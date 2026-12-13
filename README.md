# TutorialKit Starter

👋 Welcome to TutorialKit!

This README includes everything you need to start writing your tutorial content quickly.

## Project Structure

```bash
.
├── astro.config.mjs    # TutorialKit uses Astro 🚀 (https://astro.build)
├── src
│   ├── ...
│   ├── content
│   │   └── tutorial    # Your tutorial content lives here
│   └── templates       # Your templates (see below for more information)
├── public
│   ├── favicon.svg
│   └── logo.svg        # Default logo used in top left for your tutorial
├── ...
├── theme.ts            # Customize the theme of the tutorial
└── uno.config.ts       # UnoCSS config (https://unocss.dev/)
```

## Getting Started

**Prerequisite:** Node.js **24.x** with npm 11+ (see `.nvmrc` / `engines` in `package.json`; Node 18 is no longer supported, including on Vercel). With nvm: `nvm install 24 && nvm use 24`.

Make sure you have all dependencies installed and started the dev server:

```bash
npm install
npm run dev
```

## UI Structure

```markdown
┌─────────────────────────────────────────────────────┐
│ ● ● ●                                               │
├───────────────────────────┬─────────────────────────┤
│                           │                         │
│                           │                         │
│                           │                         │
│                           │                         │
│                           │       Code Editor       │
│                           │                         │
│                           │                         │
│                           │                         │
│                           │                         │
│          Content          ├─────────────────────────┤
│                           │                         │
│                           │                         │
│                           │  Preview & Boot Screen  │
│                           │                         │
│                           │                         │
│                           ├─────────────────────────┤
│                           │                         │
│                           │        Terminal         │
│                           │                         │
└───────────────────────────┴─────────────────────────┘
```

## Authoring Content

A tutorial consists of parts, chapters, and lessons. For example:

- Part 1: Basics of Vite
  - Chapter 1: Introduction
    - Lesson 1: Welcome!
    - Lesson 2: Why Vite?
    - …
  - Chapter 2: Your first Vite project
- Part 2: CLI
  - …

Your content is organized into lessons, with chapters and parts providing a structure and defining common metadata for these lessons.

Here’s an example of how it would look like in `src/content/tutorial`:

```bash
tutorial
├── 1-basics-of-vite
│   ├── 1-introduction
│   │   ├── 1-welcome
│   │   │   ├── content.md    # The content of your lesson
│   │   │   ├── _files        # Initial set of files
│   │   │   │   └── ...
│   │   │   └── _solution     # Solution of the lesson
│   │   │       └── ...
│   │   ├── 2-why-vite
│   │   │   ├── content.md
│   │   │   └── _files
│   │   │       └── ...
│   │   └── meta.md           # Metadata for the chapter
│   └── meta.md               # Metadata for the part
├── 2-advanced
│   ├── ...
│   └── meta.md
└── meta.md                   # Metadata for the tutorial
```

### Supported Content Formats

Content can be either written as Markdown (`.md`) files or using [MDX](https://mdxjs.com/) (`.mdx`). Files have a Front Matter at the top that contains the metadata and everything that comes after is the content of your lesson.

**Example**

```markdown
---
type: lesson
title: Welcome!
---

# Welcome to TutorialKit!

In this tutorial we'll walk you through how to setup your environment to
write your first tutorial 🤩
```

The metadata file (`meta.md`) of parts, chapters, and lessons do not contain any content. It only contains the Front Matter for configuration.

### Metadata

Here is an overview of the properties that can be used as part of the Front Matter:

| Property        | Required | Type                        | Inherited | Description                                                                                                                                           |
| --------------- | -------- | --------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| type            | ✅       | `part \| chapter \| lesson` | ❌        | The type of the metadata.                                                                                                                             |
| title           | ✅       | `string`                    | ❌        | The title of the part, chapter, or lesson.                                                                                                            |
| slug            |          | `string`                    | ❌        | Let’s you customize the URL pathname which is `/:partSlug/:chapterSlug/:lessonSlug`.                                                                  |
| previews        |          | `Preview[]`                 | ✅        | Configure which ports should be used for the previews. If not specified, the lowest port will be used.                                                |
| autoReload      |          | `boolean`                   | ✅        | Navigating to a lesson that specifies `autoReload` will always reload the preview. This is typically only needed if your server does not support HMR. |
| prepareCommands |          | `Command[]`                 | ✅        | List of commands to execute sequentially. They are typically used to install dependencies or to run scripts.                                          |
| mainCommand     |          | `Command`                   | ✅        | The main command to be executed. This command will run after the `prepareCommands`.                                                                   |

A `Command` has the following shape:

```ts
string | [command: string, title: string] | { command: string, title: string }
```

The `title` is used as part of the boot screen (see [UI Structure](#ui-structure)).

A `Preview` has the following shape:

```ts
string | [port: number, title: string] | { port: number, title: string }
```

In most cases, metadata is inherited. For example, if you specify a `mainCommand` on a chapter without specifying it on any of its lessons, each lesson will use the `mainCommand` from its respective chapter. This extends to chapter and parts as well.

## Google Sign-In & Exercise Solutions

### Login with Google
Real Google login uses Google Identity Services (button in the top bar,
One Tap prompt from exercise gates) with the ID token verified server-side
in `src/pages/api/auth/google.ts`. To enable it:

1. Create an OAuth 2.0 **Web application** client in
   [Google Cloud Console](https://console.cloud.google.com/apis/credentials)
   with authorized JavaScript origins `http://localhost:4321` (dev) and your
   production domain.
2. Copy `.env.example` to `.env` and set `PUBLIC_GOOGLE_CLIENT_ID` to the
   client ID (no client secret needed) and a strong `AUTH_SECRET`
   (`openssl rand -hex 32`, required in production).
3. Restart the dev server / redeploy.

The fake "demo" login (any typed email) only works under `npm run dev` when
`PUBLIC_ALLOW_DEMO_GOOGLE_AUTH=true` and no client ID is set; it is disabled
in production builds.

### No solutions are shipped to students
TutorialKit bundles every `_solution/` folder into a public
`*-solution.json` file that any student could download. Therefore this repo
contains **no `_solution/` folders at all** (and `.gitignore` blocks them).
Grading does not need them: `src/lib/exercise-tests.ts` checks student code
against assertions and the calculator is graded server-side with Playwright.

### Login screen, full screen & anti-cheat guard

- **Login screen first:** unauthenticated visitors see a full-screen
  "Login with your Google email" screen (`GoogleAuthBar`) covering the app
  until Google sign-in succeeds.
- **Full screen after login:** sign-in requests full-screen mode
  (`src/lib/fullscreen.ts`); a ⛶ Fullscreen button in the top bar can
  re-enter it. Browsers require a user gesture for fullscreen, so if the
  browser rejects the automatic request, the next click (e.g. the warning
  dialog's Continue button) enters it.
- **Anti-cheat guard** (`AntiCheatGuard`, active only while logged in):
  Esc, Ctrl/Cmd+C, Ctrl/Cmd+V, PrintScreen and right-click are blocked;
  the screen blurs and a warning appears. Exiting full screen (which is
  what Esc does in fullscreen — browsers reserve that key) is detected via
  `fullscreenchange` and also triggers the warning.
  Limits: a web page cannot block OS screenshots (Win+Shift+S, phone
  cameras) or keys the browser never delivers to the page — this is a
  deterrent, not DRM.

### Lessons: Adding JavaScript to HTML

Two new first lessons under *Adding JavaScript to HTML*:
`1-script-tag-inline` (inline `<script>` before `</body>`) and
`2-external-script-file` (`<script src="main.js" defer>`), each with an
`ExerciseGate` check in `src/lib/exercise-tests.ts`.

### Dummy login (Google-style, no password) & local state

When no real `PUBLIC_GOOGLE_CLIENT_ID` is configured, set
`PUBLIC_ALLOW_DUMMY_LOGIN=true` (e.g. in Vercel env vars) to enable a dummy
login that mimics the Google sign-in flow for lab practice:

- **Email step:** Google-style “Sign in — to continue to Lab 2” card asking
  only for the student’s email. **No password is collected, ever.**
- **Confirmation step:** “Hi, \<name\>! … Continue to Lab 2 with this
  account?” — the student explicitly confirms before being signed in.
- The card footer carries a very small line: “Demo login for lab practice —
  not a verified Google sign-in. No password is collected.” Anyone who types
  an email is signed in as that email, so this is a practice/demo login,
  not an identity check. If a real Client ID is set later, real Google
  sign-in automatically takes precedence and the dummy flow hides.

**Local state preservation (same browser/device):** session, completed
lessons, and half-written code drafts (`ExerciseGate` autosaves every few
seconds and on exit) are kept in `localStorage` per student email, so
exiting and rejoining resumes at the furthest unlocked lesson with the
draft restored. The **Exit** button (top bar) signs out without triggering
the anti-cheat warning and preserves that state. State is wiped only when
the full assignment is submitted (successful PDF report download in
`CalculatorGrader`), so the next student on the device starts fresh.
