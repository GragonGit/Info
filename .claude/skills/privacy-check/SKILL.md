---
name: privacy-check
description: Check the Impressum & Datenschutzerklärung (site/index.html) against every project that links to it, scanning each repo's default branch and live site, and fix the text. Use when asked to check or update the privacy policy, or when a linked project changed what it loads, stores or sends.
---

# Privacy check

`site/index.html` is the Impressum and privacy policy for every project that links to `https://gragongit.github.io/Info/`. The linked projects are listed in [`projects.json`](projects.json), the single source of truth for that list. [`scan.mjs`](scan.mjs) gathers the **evidence**. You judge it against the policy text.

## Steps

1. **Scan.** Run `node .claude/skills/privacy-check/scan.mjs` from the repo root. It takes about a minute and prints a Markdown report. For each project, the report covers three sources: a sparse clone of the default branch, the live bundle, and a headless browser visit. A **discovery** section lists repos that link here. Done when the report printed. If the visit part says "skipped", tell the user that the browser check is missing.

2. **Sync the list.** Add every repo listed under "linking the Info page but missing from projects.json" to `projects.json`. Give each one a name, the repo, its live URL and a new `section`. Repos under "no longer linking": first check whether the default branch is just behind (an old commit date). If it is, keep the entry and note it. Otherwise ask the user whether to drop the project. Done when `projects.json` and the discovery section agree.

3. **Judge.** Go through each project's policy section (see `section` in `projects.json`) plus the general sections. For every evidence line in the report, read the code behind it in the clone (path in the report header). Find out what is stored or sent, where it goes, and whether it happens on a plain visit or only after a user action. Give each line one **verdict**:
   - **covered**: a sentence in the policy describes it.
   - **gap**: real processing the policy does not describe.
   - **false claim**: the policy promises something the evidence contradicts.
   - **project bug**: processing that needs consent or is avoidable. The fix belongs in the project, not in the policy (see the rules below).

   Done when every evidence line of every project has a verdict.

4. **Re-verify dated facts.** Check each one against its primary source:
   - [GitHub Pages: data collection](https://docs.github.com/en/pages/getting-started-with-github-pages/about-github-pages#data-collection). Does it still say that visitor IPs are logged?
   - [GitHub General Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement): addresses of GitHub, Inc. and GitHub B.V., and the EU-U.S. Data Privacy Framework section.
   - The EU-U.S. Data Privacy Framework adequacy decision (EU) 2023/1795 is still in force. Latombe's appeal is pending at the CJEU as C-703/25 P.
   - [§ 7 DDG](https://www.gesetze-im-internet.de/ddg/__7.html) still refers to Art. 4–8 DSA.

   Done when each fact is confirmed or reported as changed.

5. **Edit.** Fix every gap and false claim in `site/index.html`. A new project gets its own `<h3>` under „6. Meine Projekte“. If the text changed, set „Stand:“ to the current month. Match the existing voice: German, „ich“ for the author and „Sie“ for the reader, plain short sentences. Run `node build.mjs --demo` to check that the build still works. Done when every gap and false claim is fixed and the build passes.

6. **Report.** Give the user:
   - a table: project, verdict summary, what changed in the text;
   - every project bug, with its repo, file and suggested fix;
   - every project whose live site differs from its default branch, because a deploy is pending.

   Leave committing and pushing to the user.

## Judging rules

- **Plain visit, request to another host.** The visitor's IP goes to a third party without them asking. That is a project bug unless it is unavoidable: self-host fonts, icons and scripts. The report's `visit: requests to other hosts` line is decisive.
- **Plain visit, storage written.** This covers cookies, localStorage, sessionStorage, IndexedDB, Cache Storage and service workers. It is allowed without consent only if it is strictly necessary for a function the visitor asked for (§ 25 Abs. 2 Nr. 2 TDDDG). Otherwise it is a project bug.
- **Consent-only processing.** Analytics, tracking, ads, embeds (video, maps), and error reporting to third parties need consent. Report them as project bugs and ask the user before adding any consent mechanism.
- **After a user action.** If the user triggers a request (pasting an image URL, connecting a GitHub token), the project's section must say what goes where and who is responsible. If data is stored after user input and stays on the device, the section „Speicherung in Ihrem Browser“ plus one sentence in the project's section covers it.
- **Links.** A plain `<a href>` to another site is covered by „7. Links zu anderen Seiten“. A host name in code or in the bundle is not a request; the visit decides.
- **Dead code.** Bundle markers like `document.cookie` or `i18n_redirected` can be dead library code. If the visit shows no cookie, there is none.
- **Shared origin.** Every project shares the origin `gragongit.github.io` and therefore its storage. Each project's keys must carry a project prefix. An unprefixed key is a project bug.

## Gotchas

- Discovery only sees public repos. A private repo (Simply Ranked) is checked only because it is in `projects.json`. Cloning it uses the user's git credentials.
- A project that is not live (HTTP 404) has no visit evidence. Judge it from source only and say so in the report.
