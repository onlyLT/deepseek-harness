# snippets.md — 内联样式 HTML 片段库

正文所有区块**只从本文件挑选、填占位符**，不额外自创样式 / class。所有片段均为纯内联 `style`，不依赖任何外部 CSS，可直接粘贴进公众号编辑器。配色与字号见 `theme.json`（paper-press 主题）。

占位符用 `{{xxx}}` 标出，替换为实际内容后即可使用；未用到的片段可整段省略。

---

## hero-title — 首屏钩子题

用于文章开头：题图（可选）+ 主问句钩子题 + 副标题（作者/原题）+ 期号与阅读时长。

```html
<section style="margin: 0 0 2.5em 0; padding: 0; text-align: center;">
  <img src="{{hero_src}}" alt="{{hero_alt}}" style="width: 100%; max-width: 100%; display: block; margin: 0 auto 1.5em auto;" />
  <h1 style="font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif; font-size: 28px; line-height: 1.4; color: #1a1a1a; margin: 0 0 0.5em 0; font-weight: 700;">{{title_hook_main}}</h1>
  <p style="font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif; font-size: 14px; line-height: 1.6; color: #777777; margin: 0;">{{title_hook_sub}}</p>
  <p style="font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif; font-size: 14px; line-height: 1.6; color: #777777; margin: 0.5em 0 0 0;">{{issue_label}} · 预计阅读 {{reading_time}}</p>
</section>
```

若无题图，`<img>` 整行可省略，直接从 `<h1>` 开始。

---

## section-h2 — 二级小节标题

每个主体小节的标题条，底部暗红细线分隔。

```html
<h2 style="font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif; font-size: 22px; line-height: 1.5; color: #1a1a1a; margin: 2.5em 0 1em 0; padding-bottom: 0.4em; border-bottom: 2px solid #a23434; font-weight: 700;">{{section_title}}</h2>
```

---

## callout-quote — 关键直引卡片

放大呈现源文中的关键直引句，米色底 + 暗红左边框。

```html
<blockquote style="margin: 1.5em 0; padding: 16px 20px; background: #f5f2e8; border-left: 4px solid #a23434; font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;">
  <p style="margin: 0 0 0.5em 0; font-size: 16px; line-height: 1.78; color: #1a1a1a;">{{quote_text}}</p>
  <p style="margin: 0; font-size: 14px; line-height: 1.6; color: #777777; text-align: right;">—— {{quote_source}}</p>
</blockquote>
```

`quote_source` 写出处定位（页码 / 小节标题 / 时间戳），无精确出处填 N/A，但不可整体省略来源。

---

## data-figure — 示意图 / 数据图容器

配图统一走此容器：图 + 图注 + 数据来源。

```html
<figure style="margin: 2em 0; text-align: center;">
  <img src="{{figure_src}}" alt="{{figure_alt}}" style="width: 100%; max-width: 100%; display: block; margin: 0 auto;" />
  <figcaption style="margin-top: 0.8em; font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif; font-size: 14px; line-height: 1.6; color: #444444;">
    <strong style="color: #1a1a1a;">{{figure_id}}</strong> {{figure_caption}}
    <br /><span style="color: #777777;">数据来源:{{figure_source}}</span>
  </figcaption>
</figure>
```

若图用内联 SVG 直接绘制（无外部图片文件），把 `<img ... />` 替换为内联 `<svg ...>...</svg>`（尺寸、颜色仍用 theme 配色与字体栈），其余 `<figcaption>` 结构不变。

---

## footer-meta — 文末落款

放在正文最后：参考文献 + 延伸阅读 + 期号/栏目落款。期数/栏目信息统一落在这里，不散落在正文中。

```html
<footer style="margin: 3em 0 0 0; padding-top: 1.5em; border-top: 1px solid #dddddd; font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;">
  <h3 style="font-size: 18px; line-height: 1.5; color: #1a1a1a; margin: 0 0 0.8em 0; font-weight: 700;">参考文献</h3>
  <p style="font-size: 14px; line-height: 1.7; color: #444444; margin: 0 0 1.5em 0;">{{paper_citation}}</p>
  <h3 style="font-size: 18px; line-height: 1.5; color: #1a1a1a; margin: 0 0 0.8em 0; font-weight: 700;">延伸阅读</h3>
  <div style="font-size: 14px; line-height: 1.7; color: #444444; margin: 0 0 1.5em 0;">{{further_reading}}</div>
  <p style="font-size: 14px; line-height: 1.6; color: #777777; margin: 1.5em 0 0 0; text-align: center;">{{issue_label}}</p>
</footer>
```

---

## 正文段落（无专用片段，直接用 `<p>`）

正文叙述段落不套用上面任何容器，直接：

```html
<p style="font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif; font-size: 16px; line-height: 1.78; color: #1a1a1a; margin: 0 0 1.5em 0;">{{para_text}}</p>
```
