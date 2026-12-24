# Offline output rendering dependencies

| Component | Version | Upstream | License |
| --- | --- | --- | --- |
| Mermaid browser bundle | 11.17.2 | https://github.com/mermaid-js/mermaid | MIT |
| KaTeX browser bundle, auto-render and fonts | 0.16.47 | https://github.com/KaTeX/KaTeX | MIT; see included LICENSE |

These pinned browser assets are distributed with the desktop client. They are loaded locally and do not fetch chat content through a rendering service. Mermaid uses strict rendering; KaTeX runs with trust disabled and bounded expansion. The output renderer retains code/source fallbacks when a diagram or formula cannot be rendered.
