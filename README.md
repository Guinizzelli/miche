# Miche

Miche is an experimental fork of [MikeOSS](https://github.com/Open-Legal-Products/mike), an open-source legal AI platform. MikeOSS is the foundation of this project, and I highly recommend checking it out. You can also visit [mikeoss.com](https://mikeoss.com).

## What's different

- **Canvas and Pipelex:** Build visual workflows that orchestrate multiple AI calls, including parallel branches and conditional steps. [Pipelex](https://github.com/Pipelex/pipelex) adds explicit structure and control to the workflow; model outputs remain probabilistic.
- **Atelier:** Create and edit reusable HTML templates from prompts or images, then map content into Canvas template zones.
- **Document output:** Render workflow results as HTML and export them to PDF, with optional DOCX templates.
- **Workflow controls:** Configure models for individual steps, inspect run history and adjust template mappings.

Miche is an evolving personal project. Features and deployment setup may change.

## Getting started

See the [local development guide](docs/local-development.md), the [Vercel deployment guide](docs/vercel.md), and the [documentation index](docs/README.md). For an existing deployment, review the [Miche hosted upgrade notes](docs/miche-hosted-upgrade.md) before applying database changes.

## Credits and license

Miche builds on the work of the [MikeOSS contributors](https://github.com/Open-Legal-Products/mike) and uses [Pipelex](https://github.com/Pipelex/pipelex). The project is distributed under the [GNU Affero General Public License v3.0](LICENSE). Bundled contract templates retain their respective publishers' licenses and notices; see [template credits](docs/preset-templates.md).

