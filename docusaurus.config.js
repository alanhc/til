// @ts-check
// `@type` JSDoc annotations allow editor autocompletion and type checking
// (when paired with `@ts-check`).
// There are various equivalent ways to declare your Docusaurus config.
// See: https://docusaurus.io/docs/api/docusaurus-config
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import {themes as prismThemes} from 'prism-react-renderer';
import {nativeIdealImageRemarkPlugin} from 'docusaurus-plugin-native-ideal-image';
import {visit} from 'unist-util-visit';

// This runs in Node.js - Don't use client-side code here (browser APIs, JSX...)

// nativeIdealImage 會把 markdown 裡所有 ![](...) 交給 sharp 轉成 JPEG／WebP，SVG 也不例外。
// CI runner 沒有中日韓字型，SVG 裡的中文會被畫成方塊（cuda-hello-world 就是這樣壞的），
// 轉成點陣圖也會失去 SVG 的深淺色切換。所以 SVG 先藏起來不讓它處理，原樣交給瀏覽器畫。
const skipSvg = (plugin) => (options) => {
  const transform = plugin(options);
  return async (ast, ...rest) => {
    const hidden = [];
    visit(ast, {type: 'mdxJsxTextElement', name: 'img'}, (node) => {
      const src = node.attributes.find((a) => a.name === 'src')?.value;
      const text = typeof src === 'string' ? src : src?.value;
      if (typeof text === 'string' && /\.svg(?:[?#"]|$)/i.test(text)) {
        node.name = 'img-svg-skip';
        hidden.push(node);
      }
    });
    const result = await transform(ast, ...rest);
    for (const node of hidden) node.name = 'img';
    return result;
  };
};

const baseUrl = '/til/';

// plugin-sitemap 的 ignorePatterns 是拿 route.path 去比對，而 route.path 一律
// 含 baseUrl（例如 /til/docs/map），所以這裡的 pattern 必須自己帶上 /til 前綴，
// 不然一條都不會命中。
const withBaseUrl = (p) => `${baseUrl}${p.replace(/^\//, '')}`;

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: 'alanhc\'s TIL',
  tagline: 'Today I Learned',
  favicon: 'img/favicon.ico',

  // Future flags, see https://docusaurus.io/docs/api/docusaurus-config#future
  future: {
    v4: true, // Improve compatibility with the upcoming Docusaurus v4
  },

  // Set the production url of your site here
  url: 'https://alanhc.github.io',
  // Set the /<baseUrl>/ pathname under which your site is served
  // For GitHub pages deployment, it is often '/<projectName>/'
  baseUrl,

  // GitHub pages deployment config.
  // If you aren't using GitHub pages, you don't need these.
  organizationName: 'alanhc', // Usually your GitHub org/user name.
  projectName: 'til', // Usually your repo name.
  trailingSlash: false,
  
  onBrokenLinks: 'throw',

  // Even if you don't use internationalization, you can use this field to set
  // useful metadata like html lang. For example, if your site is Chinese, you
  // may want to replace "en" with "zh-Hans".
  i18n: {
    defaultLocale: 'zh-Hant',
    locales: ['zh-Hant'],
  },

  presets: [
    [
      'classic',
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          sidebarPath: './sidebars.js',
          // Please change this to your repo.
          // Remove this to remove the "edit this page" links.
          editUrl:
            'https://github.com/alanhc/til/tree/main/',
          remarkPlugins: [remarkMath, [skipSvg(nativeIdealImageRemarkPlugin), {}]],
          rehypePlugins: [rehypeKatex],
        },
        blog: {
          showReadingTime: true,
          feedOptions: {
            type: ['rss', 'atom'],
            xslt: true,
          },
          // Please change this to your repo.
          // Remove this to remove the "edit this page" links.
          editUrl:
            'https://github.com/alanhc/til/tree/main/',
          // Useful options to enforce blogging best practices
          onInlineTags: 'warn',
          onInlineAuthors: 'warn',
          onUntruncatedBlogPosts: 'warn',
        },
        theme: {
          customCss: './src/css/custom.css',
        },
        // sitemap 只放真正有內容的頁。tag / author / archive 這類導覽頁沒有獨立
        // 內容價值，搜尋頁更是 crawl trap；全部塞進 sitemap 只會稀釋整站評分。
        sitemap: {
          ignorePatterns: [
            '/search',
            '/docs/tags',
            '/docs/tags/**',
            '/blog/tags',
            '/blog/tags/**',
            '/blog/authors',
            '/blog/authors/**',
            '/blog/archive',
            // Docusaurus 預設範例文章，還沒換成真內容前不主動送索引
            '/blog/first-post',
          ].map(withBaseUrl),
        },
      }),
    ],
  ],

  plugins: [
    // 圖片壓縮成 webp/jpeg + responsive srcset + 低畫質 placeholder。
    // build/assets/images 原本 154MB（單張最大 11MB），全部直送讀者。
    // 註：官方 @docusaurus/plugin-ideal-image 只吃 <IdealImage> component，
    // 對 markdown 的 ![](...) 無效，所以改用這個有 remark plugin 的版本。
    [
      'docusaurus-plugin-native-ideal-image',
      {
        presets: {
          default: {
            formats: ['webp', 'jpeg'],
            sizes: [640, 1280, 1920],
            lqip: true,
          },
        },
        // dev 模式跳過壓縮，不然 hot reload 會很痛苦
        disableInDev: true,
      },
    ],
    // 舊網址導向。這些是從 git rename 史撈出來的，搬檔前的連結不要變 404。
    [
      '@docusaurus/plugin-client-redirects',
      {
        redirects: [
          {from: '/docs/Android/Android', to: '/docs/android'},
          {from: '/docs/Android/build', to: '/docs/Android/android_build_project'},
          {from: '/docs/OpenBMC/openbmc', to: '/docs/BMC/openbmc'},
          {from: '/docs/OpenBMC/debug', to: '/docs/BMC/debug'},
          {from: '/docs/OpenBMC/hardwate', to: '/docs/BMC/hardware'},
          {from: '/docs/BMC/ic-design-flow', to: '/docs/半導體/ic-design-flow'},
          {from: '/docs/DSA/linked_list_101', to: '/docs/DSA/Linked_List/linked_list'},
          {from: '/docs/dsa_Boyer-Moore', to: '/docs/DSA/Boyer-Moore'},
          {from: '/docs/google_ai', to: '/docs/AI/google/ai_google_ai'},
          {from: '/docs/google_ai_studio', to: '/docs/AI/google/ai_google_ai_studio'},
          {from: '/docs/google_notebook_lm', to: '/docs/AI/google/ai_google_notebook_lm'},
          {from: '/docs/n8n', to: '/docs/tools/automation'},
          {from: '/docs/ubuntu/ppa_error', to: '/docs/Linux/ubuntu_ppa_error'},
          {from: '/docs/money/money', to: '/docs/investing/money'},
          {from: '/docs/money/投資', to: '/docs/investing/投資'},
          {from: '/docs/article-zh', to: '/docs/Android/pixel/pixel8-cpu-gpu-npu-benchmark'},
          {from: '/blog/bbb-kernel-7.3-bringup', to: '/docs/Embedded/bbb-kernel-7.3-bringup'},
          {from: '/blog/bbb-kernel-7.3-bringup-en', to: '/docs/Embedded/bbb-kernel-7.3-bringup-en'},
          // 2026-12 docs/ 根目錄散筆記歸進主題資料夾（第 1 批：investing、career、tools、perf、
          // Linux、BMC、DSA）。舊網址導向新位置。
          {from: '/docs/Learning', to: '/docs/career/Learning'},
          {from: '/docs/automation', to: '/docs/tools/automation'},
          {from: '/docs/benchmark', to: '/docs/perf/benchmark'},
          {from: '/docs/benchmark_ipad_air', to: '/docs/perf/benchmark_ipad_air'},
          {from: '/docs/binary-search-bug', to: '/docs/DSA/binary-search-bug'},
          {from: '/docs/browser_performance_benchmark', to: '/docs/perf/browser_performance_benchmark'},
          {from: '/docs/chrome_extension', to: '/docs/tools/chrome_extension'},
          {from: '/docs/cloudflare', to: '/docs/tools/cloudflare'},
          {from: '/docs/cpu_dvfs', to: '/docs/perf/cpu_dvfs'},
          {from: '/docs/crawler', to: '/docs/tools/crawler'},
          {from: '/docs/cuda-hello-world', to: '/docs/tools/cuda-hello-world'},
          {from: '/docs/data_viz', to: '/docs/tools/data_viz'},
          {from: '/docs/discord', to: '/docs/tools/discord'},
          {from: '/docs/docker_debug_network', to: '/docs/tools/docker_debug_network'},
          {from: '/docs/git', to: '/docs/tools/git'},
          {from: '/docs/grow', to: '/docs/career/grow'},
          {from: '/docs/health', to: '/docs/career/health'},
          {from: '/docs/hibernation', to: '/docs/Linux/hibernation'},
          {from: '/docs/job_interview', to: '/docs/career/job_interview'},
          {from: '/docs/life', to: '/docs/career/life'},
          {from: '/docs/money', to: '/docs/investing/money'},
          {from: '/docs/obsidian', to: '/docs/tools/obsidian'},
          {from: '/docs/openbmc_canopybmc', to: '/docs/BMC/openbmc_canopybmc'},
          {from: '/docs/os_priority_inversion', to: '/docs/perf/os_priority_inversion'},
          {from: '/docs/performance_experient', to: '/docs/perf/performance_experient'},
          {from: '/docs/pmu-ftrace-emi', to: '/docs/perf/pmu-ftrace-emi'},
          {from: '/docs/power_benchmark', to: '/docs/perf/power_benchmark'},
          {from: '/docs/preflight', to: '/docs/tools/preflight'},
          {from: '/docs/productivity', to: '/docs/career/productivity'},
          {from: '/docs/redundancy-overload', to: '/docs/career/redundancy-overload'},
          {from: '/docs/remote_server_idea', to: '/docs/tools/remote_server_idea'},
          {from: '/docs/security', to: '/docs/tools/security'},
          {from: '/docs/software_engineering', to: '/docs/tools/software_engineering'},
          {from: '/docs/ssh-tunnel', to: '/docs/tools/ssh-tunnel'},
          {from: '/docs/stock_個股風險', to: '/docs/investing/stock_個股風險'},
          {from: '/docs/supabase', to: '/docs/tools/supabase'},
          {from: '/docs/tailscale-finder-vnc-taildrive', to: '/docs/tools/tailscale-finder-vnc-taildrive'},
          {from: '/docs/telemetry-otel-bmc-grafana', to: '/docs/BMC/telemetry-otel-bmc-grafana'},
          {from: '/docs/tool', to: '/docs/tools/tool'},
          {from: '/docs/ubuntu_cmds', to: '/docs/Linux/ubuntu_cmds'},
          {from: '/docs/ubuntu_ppa_error', to: '/docs/Linux/ubuntu_ppa_error'},
          {from: '/docs/why-big-companies-hunt-for-owners', to: '/docs/career/why-big-companies-hunt-for-owners'},
          {from: '/docs/why-big-companies-hunt-for-owners-en', to: '/docs/career/why-big-companies-hunt-for-owners-en'},
          {from: '/docs/人際', to: '/docs/career/人際'},
          {from: '/docs/反直覺', to: '/docs/career/反直覺'},
          {from: '/docs/學習', to: '/docs/career/Learning'},
          {from: '/docs/房', to: '/docs/investing/房'},
          {from: '/docs/投資', to: '/docs/investing/投資'},
          {from: '/docs/投資計劃', to: '/docs/investing/投資計劃'},
          {from: '/docs/振奮人心的音樂', to: '/docs/career/振奮人心的音樂'},
          {from: '/docs/當責', to: '/docs/career/當責'},
          {from: '/docs/程式交易', to: '/docs/investing/程式交易'},
          {from: '/docs/簡報', to: '/docs/career/簡報'},
          {from: '/docs/說不', to: '/docs/career/說不'},
          {from: '/docs/酒田戰法', to: '/docs/investing/酒田戰法'},
          {from: '/docs/銀行操作', to: '/docs/investing/money'},
          // 第 2 批：AI 類筆記歸進 AI/（含 AI/claude、AI/google）。
          {from: '/docs/HERMES_AI_KUBERNETES_SECURITY_ARCHITECTURE', to: '/docs/AI/HERMES_AI_KUBERNETES_SECURITY_ARCHITECTURE'},
          {from: '/docs/HERMES_AI_KUBERNETES_SECURITY_ARCHITECTURE_EN', to: '/docs/AI/HERMES_AI_KUBERNETES_SECURITY_ARCHITECTURE_EN'},
          {from: '/docs/VAD語音喚醒', to: '/docs/AI/VAD語音喚醒'},
          {from: '/docs/agent', to: '/docs/AI/agent'},
          {from: '/docs/ai-firmware-mcp-skills-harness', to: '/docs/AI/ai-firmware-mcp-skills-harness'},
          {from: '/docs/ai-why-companies-struggle-agentic-ai', to: '/docs/AI/ai-why-companies-struggle-agentic-ai'},
          {from: '/docs/ai-why-companies-struggle-agentic-ai-en', to: '/docs/AI/ai-why-companies-struggle-agentic-ai-en'},
          {from: '/docs/ai_apple_intelligence', to: '/docs/AI/ai_apple_intelligence'},
          {from: '/docs/ai_basic_knowledge', to: '/docs/AI/ai_basic_knowledge'},
          {from: '/docs/ai_bmc', to: '/docs/AI/ai_bmc'},
          {from: '/docs/ai_chatgpt', to: '/docs/AI/gpts'},
          {from: '/docs/ai_google_ai', to: '/docs/AI/google/ai_google_ai'},
          {from: '/docs/ai_google_ai_studio', to: '/docs/AI/google/ai_google_ai_studio'},
          {from: '/docs/ai_google_antigravaty', to: '/docs/AI/google/ai_google_antigravaty'},
          {from: '/docs/ai_google_gemini', to: '/docs/AI/google/ai_google_gemini'},
          {from: '/docs/ai_google_notebook_lm', to: '/docs/AI/google/ai_google_notebook_lm'},
          {from: '/docs/ai_inference', to: '/docs/AI/ai_inference'},
          {from: '/docs/ai_jan_ai', to: '/docs/AI/ai_jan_ai'},
          {from: '/docs/ai_testing', to: '/docs/AI/ai_testing'},
          {from: '/docs/ai_vscode', to: '/docs/AI/ai_vscode'},
          {from: '/docs/ai_whisper', to: '/docs/AI/ai_whisper'},
          {from: '/docs/ai整理.excalidraw', to: '/docs/AI/ai整理.excalidraw'},
          {from: '/docs/claude', to: '/docs/AI/claude'},
          {from: '/docs/claude_channel', to: '/docs/AI/claude/claude_code'},
          {from: '/docs/claude_code', to: '/docs/AI/claude/claude_code'},
          {from: '/docs/claude_install', to: '/docs/AI/claude/claude_install'},
          {from: '/docs/claude_remote_playwright_mcp', to: '/docs/AI/claude/claude_remote_playwright_mcp'},
          {from: '/docs/claude_skills', to: '/docs/AI/claude/claude_skills'},
          {from: '/docs/claude_ui', to: '/docs/AI/claude/claude_code'},
          {from: '/docs/claude_use_ollama', to: '/docs/AI/claude/claude_use_ollama'},
          {from: '/docs/deeplearning_ai_aisuite', to: '/docs/AI/deeplearning_ai_aisuite'},
          {from: '/docs/firecrawl', to: '/docs/AI/firecrawl'},
          {from: '/docs/gemini', to: '/docs/AI/google/ai_google_gemini'},
          {from: '/docs/gemini_google_sheet', to: '/docs/AI/google/gemini_google_sheet'},
          {from: '/docs/gpts', to: '/docs/AI/gpts'},
          {from: '/docs/hermes', to: '/docs/AI/hermes_kubernetes'},
          {from: '/docs/hermes_kubernetes', to: '/docs/AI/hermes_kubernetes'},
          {from: '/docs/jev-decision-model-for-firmware-ci', to: '/docs/AI/jev-decision-model-for-firmware-ci'},
          {from: '/docs/mcp', to: '/docs/AI/mcp'},
          {from: '/docs/ollama_export_in_vpn', to: '/docs/AI/ollama_export_in_vpn'},
          {from: '/docs/open-weight-llm', to: '/docs/AI/open-weight-llm'},
          {from: '/docs/openclaw', to: '/docs/AI/openclaw'},
          {from: '/docs/openclaw_jan_ai', to: '/docs/AI/openclaw'},
          {from: '/docs/openwebui', to: '/docs/AI/openwebui'},
          {from: '/docs/security_paper_CausalArmor', to: '/docs/AI/security_paper_CausalArmor'},
          {from: '/docs/skills', to: '/docs/AI/skills'},
          {from: '/docs/vad-silero-chip-performance', to: '/docs/AI/vad-silero-chip-performance'},
          {from: '/docs/vercel_skills', to: '/docs/AI/skills'},
          // 第 3 批：開機鏈、嵌入式、半導體筆記歸進 booting/、Embedded/、半導體/。
          {from: '/docs/ARM_Trusted_Firmware_解析', to: '/docs/booting/ARM_Trusted_Firmware_解析'},
          {from: '/docs/DFT_Design_for_Test_工程實務', to: '/docs/半導體/DFT_Design_for_Test_工程實務'},
          {from: '/docs/DFT_Verification_學習筆記', to: '/docs/半導體/DFT_Verification_學習筆記'},
          {from: '/docs/Secure_Boot_解析', to: '/docs/booting/Secure_Boot_解析'},
          {from: '/docs/acpi-vs-devicetree', to: '/docs/booting/acpi-vs-devicetree'},
          {from: '/docs/arm-server-boot-flow-grace', to: '/docs/booting/arm-server-boot-flow-grace'},
          {from: '/docs/arm-server-firmware-skill-map', to: '/docs/Embedded/arm-server-firmware-skill-map'},
          {from: '/docs/arm-systemready', to: '/docs/booting/arm-systemready'},
          {from: '/docs/arm-virtualization-isolation', to: '/docs/Embedded/arm-virtualization-isolation'},
          {from: '/docs/arm_trust_firmware', to: '/docs/booting/arm_trust_firmware'},
          {from: '/docs/atf', to: '/docs/booting/atf-glossary'},
          {from: '/docs/boot-flow-intro', to: '/docs/booting/boot-flow-intro'},
          {from: '/docs/bootloader', to: '/docs/booting/bootloader'},
          {from: '/docs/bringup-article', to: '/docs/Embedded/bringup-article'},
          {from: '/docs/chip', to: '/docs/半導體/晶片'},
          {from: '/docs/drm-v4l2-asoc-common-patterns', to: '/docs/Embedded/drm-v4l2-asoc-common-patterns'},
          {from: '/docs/firmware_image_management', to: '/docs/Embedded/firmware_image_management'},
          {from: '/docs/firmware_security', to: '/docs/booting/firmware_security'},
          {from: '/docs/firmware_testing', to: '/docs/Embedded/firmware_testing'},
          {from: '/docs/gpu_nvidia', to: '/docs/Embedded/gpu_nvidia'},
          {from: '/docs/grub', to: '/docs/booting/grub'},
          {from: '/docs/ic-design-flow', to: '/docs/半導體/ic-design-flow'},
          {from: '/docs/kexec', to: '/docs/booting/kexec'},
          {from: '/docs/linuxboot', to: '/docs/booting/linuxboot'},
          {from: '/docs/linuxboot-u-root', to: '/docs/booting/linuxboot-u-root'},
          {from: '/docs/mobile-trust-boundaries', to: '/docs/booting/mobile-trust-boundaries'},
          {from: '/docs/mtbf-and-why-si-owns-it', to: '/docs/半導體/mtbf-and-why-si-owns-it'},
          {from: '/docs/mtk-uart-apdma', to: '/docs/Embedded/mtk-uart-apdma'},
          {from: '/docs/optee', to: '/docs/booting/optee'},
          {from: '/docs/optee-hdcp-widevine-storage', to: '/docs/booting/optee-hdcp-widevine-storage'},
          {from: '/docs/post-silicon-validation-introduction', to: '/docs/半導體/post-silicon-validation-introduction'},
          {from: '/docs/raspberry pi', to: '/docs/Embedded/raspberry-pi'},
          {from: '/docs/rtos-coprocessor-roadmap', to: '/docs/Embedded/rtos-coprocessor-roadmap'},
          {from: '/docs/rust-firmware-notes', to: '/docs/Embedded/rust-firmware-notes'},
          {from: '/docs/secure-boot-attestation', to: '/docs/booting/secure-boot-attestation'},
          {from: '/docs/semiconductor-test-overview-cp-ft-slt-ate', to: '/docs/半導體/semiconductor-test-overview-cp-ft-slt-ate'},
          {from: '/docs/shmoo-and-electrical-validation', to: '/docs/半導體/shmoo-and-electrical-validation'},
          {from: '/docs/tegra-bsp-learning-map', to: '/docs/Embedded/tegra-bsp-learning-map'},
          {from: '/docs/tf-a', to: '/docs/booting/tf-a'},
          {from: '/docs/tf-a-optee-qemu-from-source', to: '/docs/booting/tf-a-optee-qemu-from-source'},
          {from: '/docs/til-heterogeneous-ipc-and-domains', to: '/docs/Embedded/til-heterogeneous-ipc-and-domains'},
          {from: '/docs/u-boot', to: '/docs/booting/u-boot'},
          {from: '/docs/u-root-linuxboot-20s-boot', to: '/docs/booting/u-root-linuxboot-20s-boot'},
          {from: '/docs/what-is-ate', to: '/docs/半導體/what-is-ate'},
          {from: '/docs/what-is-cp-wafer-test', to: '/docs/半導體/what-is-cp-wafer-test'},
          {from: '/docs/what-is-ft-final-test', to: '/docs/半導體/what-is-ft-final-test'},
          {from: '/docs/what-is-slt-and-why-chip-vendors-care', to: '/docs/半導體/what-is-slt-and-why-chip-vendors-care'},
          {from: '/docs/晶片', to: '/docs/半導體/晶片'},
          // 第 4 批：Android 筆記歸進 Android/（含 chip-vendor-series、pixel、boot-security、soc-planning）。
          {from: '/docs/AAOS-開發者入門', to: '/docs/Android/AAOS-開發者入門'},
          {from: '/docs/Android-Verified-Boot-AVB', to: '/docs/Android/boot-security/Android-Verified-Boot-AVB'},
          {from: '/docs/Android_build_number', to: '/docs/Android/pixel/aosp_pixel_full_workflow'},
          {from: '/docs/Microdroid', to: '/docs/Android/boot-security/Microdroid'},
          {from: '/docs/abl-avb-reversing', to: '/docs/Android/boot-security/abl-avb-reversing'},
          {from: '/docs/adb-logcat-vs-uart', to: '/docs/Android/adb-logcat-vs-uart'},
          {from: '/docs/android-build-system-chip-vendor', to: '/docs/Android/chip-vendor-series/android-build-system-chip-vendor'},
          {from: '/docs/android-build-time-optimization', to: '/docs/Android/android-build-time-optimization'},
          {from: '/docs/android-build-variants', to: '/docs/Android/android-build-variants'},
          {from: '/docs/android-gbl-intro', to: '/docs/Android/boot-security/android-gbl-intro'},
          {from: '/docs/android-kernel', to: '/docs/Android/android-kernel'},
          {from: '/docs/android-migration', to: '/docs/Android/soc-planning/android-migration'},
          {from: '/docs/android-pdk-aosp-xml', to: '/docs/Android/android-pdk-aosp-xml'},
          {from: '/docs/android-product-flavor-完整教學', to: '/docs/Android/android-product-flavor-完整教學'},
          {from: '/docs/android-remount-deep-dive', to: '/docs/Android/android-remount-deep-dive'},
          {from: '/docs/android-vendor-hook', to: '/docs/Android/android-vendor-hook'},
          {from: '/docs/android_adb', to: '/docs/Android/android_adb'},
          {from: '/docs/android_boot_flow', to: '/docs/Android/boot-security/android_boot_flow'},
          {from: '/docs/android_build_project', to: '/docs/Android/android_build_project'},
          {from: '/docs/android_engineer_skills', to: '/docs/Android/android_engineer_skills'},
          {from: '/docs/android_firmware_development_and_agentic_ai', to: '/docs/Android/android_firmware_development_and_agentic_ai'},
          {from: '/docs/android_pixel_learning', to: '/docs/Android/pixel/android_pixel_learning'},
          {from: '/docs/android_sepolicy', to: '/docs/Android/boot-security/android_sepolicy'},
          {from: '/docs/annual-android-upgrade', to: '/docs/Android/chip-vendor-series/annual-android-upgrade'},
          {from: '/docs/aosp_codebase', to: '/docs/Android/aosp_codebase'},
          {from: '/docs/aosp_pixel_full_workflow', to: '/docs/Android/pixel/aosp_pixel_full_workflow'},
          {from: '/docs/aosp_pixel_full_workflow_EN', to: '/docs/Android/pixel/aosp_pixel_full_workflow_EN'},
          {from: '/docs/boot-flow-bootloader', to: '/docs/Android/chip-vendor-series/boot-flow-bootloader'},
          {from: '/docs/bsp-branch-manifest-management', to: '/docs/Android/chip-vendor-series/bsp-branch-manifest-management'},
          {from: '/docs/camera-multimedia-pipeline', to: '/docs/Android/chip-vendor-series/camera-multimedia-pipeline'},
          {from: '/docs/dirty-sepolicy-detection', to: '/docs/Android/boot-security/dirty-sepolicy-detection'},
          {from: '/docs/dma-heap-guide', to: '/docs/Android/dma-heap-guide'},
          {from: '/docs/factory-production-flow', to: '/docs/Android/chip-vendor-series/factory-production-flow'},
          {from: '/docs/gki-kleaf-kernel-build', to: '/docs/Android/chip-vendor-series/gki-kleaf-kernel-build'},
          {from: '/docs/hal-development-aidl', to: '/docs/Android/chip-vendor-series/hal-development-aidl'},
          {from: '/docs/llama-cpp-pixel8-neon-sve-kleidiai', to: '/docs/Android/pixel/llama-cpp-pixel8-neon-sve-kleidiai'},
          {from: '/docs/llama-cpp-pixel8-sve-flash-attention', to: '/docs/Android/pixel/llama-cpp-pixel8-sve-flash-attention'},
          {from: '/docs/mainline-apex-vendor-impact', to: '/docs/Android/chip-vendor-series/mainline-apex-vendor-impact'},
          {from: '/docs/mtk-boot-deep-dive', to: '/docs/Android/boot-security/mtk-boot-deep-dive'},
          {from: '/docs/mtk-preloader-combo-header-ota', to: '/docs/Android/boot-security/mtk-preloader-combo-header-ota'},
          {from: '/docs/ota-signing-flow', to: '/docs/Android/chip-vendor-series/ota-signing-flow'},
          {from: '/docs/performance-power-tuning', to: '/docs/Android/chip-vendor-series/performance-power-tuning'},
          {from: '/docs/pixel8-bringup', to: '/docs/Android/pixel/pixel8-bringup'},
          {from: '/docs/pixel8-cpu-gpu-npu-benchmark', to: '/docs/Android/pixel/pixel8-cpu-gpu-npu-benchmark'},
          {from: '/docs/pixel8-driver-course', to: '/docs/Android/pixel/pixel8-driver-course'},
          {from: '/docs/pixel8-edgetpu-runtime-teardown', to: '/docs/Android/pixel/pixel8-edgetpu-runtime-teardown'},
          {from: '/docs/pixel8-ftrace-thermal-pressure', to: '/docs/Android/pixel/pixel8-ftrace-thermal-pressure'},
          {from: '/docs/pixel8-gxp-dsp', to: '/docs/Android/pixel/pixel8-gxp-dsp'},
          {from: '/docs/pixel8-kernel-tutorial', to: '/docs/Android/pixel/pixel8-kernel-tutorial'},
          {from: '/docs/pixel8-kleaf-vendor-module-tpstat', to: '/docs/Android/pixel/pixel8-kleaf-vendor-module-tpstat'},
          {from: '/docs/pixel_can_not_run_as_root', to: '/docs/Android/pixel/pixel_can_not_run_as_root'},
          {from: '/docs/pixel_driver', to: '/docs/Android/pixel/pixel_driver'},
          {from: '/docs/pixel_fastboot_deepdive', to: '/docs/Android/pixel/pixel_fastboot_deepdive'},
          {from: '/docs/pixel_flash_another_version', to: '/docs/Android/pixel/pixel_flash_another_version'},
          {from: '/docs/pixel_flash_debug', to: '/docs/Android/pixel/pixel_flash_debug'},
          {from: '/docs/pixel_hardware', to: '/docs/Android/pixel/pixel_hardware'},
          {from: '/docs/pixel_img', to: '/docs/Android/pixel/pixel_img'},
          {from: '/docs/pixel_root', to: '/docs/Android/pixel/pixel_root'},
          {from: '/docs/pixel_study', to: '/docs/Android/pixel/pixel_study'},
          {from: '/docs/project-treble-移植開發者筆記', to: '/docs/Android/project-treble-移植開發者筆記'},
          {from: '/docs/qualcomm-vs-mediatek-android-boot-flow', to: '/docs/Android/boot-security/qualcomm-vs-mediatek-android-boot-flow'},
          {from: '/docs/ramdump-stability-debugging', to: '/docs/Android/chip-vendor-series/ramdump-stability-debugging'},
          {from: '/docs/rust-on-android', to: '/docs/Android/chip-vendor-series/rust-on-android'},
          {from: '/docs/selinux', to: '/docs/Android/boot-security/selinux'},
          {from: '/docs/selinux-sepolicy-debugging', to: '/docs/Android/chip-vendor-series/selinux-sepolicy-debugging'},
          {from: '/docs/soc-android-planning-methodology', to: '/docs/Android/soc-planning/soc-android-planning-methodology'},
          {from: '/docs/soc-android-planning-onepager-template', to: '/docs/Android/soc-planning/soc-android-planning-onepager-template'},
          {from: '/docs/soc-android-planning-proposal-template', to: '/docs/Android/soc-planning/soc-android-planning-proposal-template'},
          {from: '/docs/soc-android-planning-worksheet', to: '/docs/Android/soc-planning/soc-android-planning-worksheet'},
          {from: '/docs/soong-android-bp-vendor-vndk', to: '/docs/Android/chip-vendor-series/soong-android-bp-vendor-vndk'},
          {from: '/docs/surfaceflinger-composition-and-debugging', to: '/docs/Android/surfaceflinger-composition-and-debugging'},
          {from: '/docs/til-agent-assisted-bsp-navigation', to: '/docs/Android/til-agent-assisted-bsp-navigation'},
          {from: '/docs/til-android-vendor-upgrade', to: '/docs/Android/soc-planning/til-android-vendor-upgrade'},
          {from: '/docs/upstream-runbook', to: '/docs/Android/upstream-runbook'},
          {from: '/docs/vendor-freeze', to: '/docs/Android/soc-planning/vendor-freeze'},
          {from: '/docs/xts-compliance-testing', to: '/docs/Android/chip-vendor-series/xts-compliance-testing'},
          {from: '/docs/工程機', to: '/docs/Android/工程機'},
          // 第 5 批：短筆記併入同主題長筆記，舊網址導向合併後的頁面。
          {from: '/docs/AI/ai_chatgpt', to: '/docs/AI/gpts'},
          {from: '/docs/AI/claude/claude_channel', to: '/docs/AI/claude/claude_code'},
          {from: '/docs/AI/claude/claude_ui', to: '/docs/AI/claude/claude_code'},
          {from: '/docs/AI/google/gemini', to: '/docs/AI/google/ai_google_gemini'},
          {from: '/docs/AI/hermes', to: '/docs/AI/hermes_kubernetes'},
          {from: '/docs/AI/llm', to: '/docs/AI/open-weight-llm'},
          {from: '/docs/AI/openclaw_jan_ai', to: '/docs/AI/openclaw'},
          {from: '/docs/AI/vercel_skills', to: '/docs/AI/skills'},
          {from: '/docs/Android/Android_build_number', to: '/docs/Android/pixel/aosp_pixel_full_workflow'},
          {from: '/docs/career/學習', to: '/docs/career/Learning'},
          {from: '/docs/investing/銀行操作', to: '/docs/investing/money'},
          {from: '/docs/半導體/chip', to: '/docs/半導體/晶片'},
          // 已移除的 Docusaurus 預設範例頁，一律導回知識地圖，不要留 404
          {
            to: '/docs/map',
            from: [
              '/docs/intro',
              '/docs/markdown-features',
              '/docs/tutorial-basics/markdown-features',
              '/docs/tutorial-basics/congratulations',
              '/docs/tutorial-basics/create-a-blog-post',
              '/docs/tutorial-basics/create-a-document',
              '/docs/tutorial-basics/create-a-page',
              '/docs/tutorial-basics/deploy-your-site',
              '/docs/tutorial-extras/manage-docs-versions',
              '/docs/tutorial-extras/translate-your-site',
              '/markdown-page',
            ],
          },
        ],
      },
    ],
    // 產生 llms.txt / llms-full.txt，讓 AI 抓得到整站筆記
    [
      'docusaurus-plugin-llms',
      {
        docsDir: 'docs',
        generateLLMsTxt: true,
        generateLLMsFullTxt: true,
        includeBlog: true,
      },
    ],
    // 點圖放大（medium-zoom）
    'docusaurus-plugin-image-zoom',
    // 離線可讀。plugin-pwa 在 dev 會自我停用，但 registerSw 仍會被 bundle 而噴
    // "Can't resolve '@theme/PwaReloadPopup'"，所以乾脆只在 production 掛上。
    process.env.NODE_ENV === 'production' && [
      '@docusaurus/plugin-pwa',
      {
        debug: false,
        offlineModeActivationStrategies: [
          'appInstalled',
          'standalone',
          'queryString',
        ],
        pwaHead: [
          {tagName: 'link', rel: 'icon', href: '/til/img/logo.svg'},
          {tagName: 'link', rel: 'manifest', href: '/til/manifest.json'},
          {tagName: 'meta', name: 'theme-color', content: '#2e8555'},
        ],
      },
    ],
  ],

  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      // 點圖放大：排除 badge/emoji 這類 inline 小圖
      zoom: {
        selector: '.markdown :not(em) > img',
        background: {
          light: 'rgb(255, 255, 255)',
          dark: 'rgb(50, 50, 50)',
        },
      },
      // Replace with your project's social card
      algolia: {
        appId: '87B0UMILN7',
        apiKey: 'fa70277f5ba8a90d8a5642ade2b3f460',
        indexName: 'alanhcio',
        contextualSearch: true,
        insights: true,
      },
      image: 'img/docusaurus-social-card.jpg',
      navbar: {
        title: 'alanhc\'s TIL',
        logo: {
          alt: 'My Site Logo',
          src: 'img/logo.svg',
        },
        items: [
          {
            type: 'docSidebar',
            sidebarId: 'tutorialSidebar',
            position: 'left',
            label: '筆記',
          },
          {to: '/blog', label: 'Blog', position: 'left'},
          { type: 'search', position: 'right' },
          {
            href: 'https://alanhc.github.io',
            label: 'Homepage',
            position: 'right',
          },
        ],
      },
      footer: {
        style: 'dark',
        links: [
          {
            title: '筆記',
            items: [
              {
                label: '知識地圖',
                to: '/docs/map',
              },
            ],
          },
          {
            title: 'Social Links',
            items: [
              {
                label: 'LinkedIn',
                href: 'https://www.linkedin.com/in/alanhc316/',
              },
              {
                label: 'GitHub',
                href: 'https://github.com/alanhc',
              },
              {
                label: 'Threads',
                href: 'https://www.threads.net/@alanhc316',
              },
            ],
          },
          {
            title: 'More',
            items: [
              {
                label: 'Blog',
                to: '/blog',
              },
            ],
          },
        ],
        copyright: `Copyright © ${new Date().getFullYear()} alanhc.`,
      },
      prism: {
        theme: prismThemes.github,
        darkTheme: prismThemes.dracula,
      },
    }),
   themes: ['@docusaurus/theme-mermaid'],
  // In order for Mermaid code blocks in Markdown to work,
  // you also need to enable the Remark plugin with this option
  markdown: {
    mermaid: true,
    hooks: {
      onBrokenMarkdownLinks: 'throw',
    },
  },
};

export default config;
