#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXT_DIR="${PROJECT_ROOT}/dist"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
RUN_ID="${TIMESTAMP}-$$"
OUT_DIR="${PROJECT_ROOT}/tmp/agent-browser-regression/${RUN_ID}"
SESSION="ext-regression-${RUN_ID}"
TRIGGER_MODE="content-script-test-hook"
TEST_HOOK_QUERY_PARAM="__ce_test_hook=1"
TEST_TRIGGER_MESSAGE="CONTENT_EXPORTER_TEST_TRIGGER"
TEST_TRIGGER_RESULT_MESSAGE="CONTENT_EXPORTER_TEST_TRIGGER_RESULT"
TEST_HOOK_READY_ATTR="data-content-exporter-test-hook-ready"
MODE="smoke"
STRESS_LOOPS="${AGENT_BROWSER_STRESS_LOOPS:-12}"
EXPORT_SMOKE_FORMAT="long-image"

DEFAULT_URLS=(
  "https://x.com/aparnadhinak/status/2026798086291427435"
  "https://x.com/koylanai/article/2025286163641118915"
  "https://arxiv.org/html/2602.16819v1"
)

if ! command -v agent-browser >/dev/null 2>&1; then
  echo "agent-browser 未安装，无法运行自动回归。" >&2
  exit 1
fi

if [[ ! -d "${EXT_DIR}" ]]; then
  echo "未找到 dist 目录，先执行构建..."
  (cd "${PROJECT_ROOT}" && npm run build)
fi

mkdir -p "${OUT_DIR}"

URLS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --stress)
      MODE="stress"
      shift
      ;;
    --loops)
      STRESS_LOOPS="$2"
      shift 2
      ;;
    *)
      URLS+=("$1")
      shift
      ;;
  esac
done

if [[ ${#URLS[@]} -eq 0 ]]; then
  if [[ "${MODE}" == "stress" ]]; then
    URLS=("${DEFAULT_URLS[0]}")
  else
    URLS=("${DEFAULT_URLS[@]}")
  fi
fi

echo "输出目录: ${OUT_DIR}"
echo "会话: ${SESSION}"
echo "模式: ${MODE}"
echo "触发方式: ${TRIGGER_MODE}"
echo ""

pass_count=0
fail_count=0

with_test_hook_url() {
  local url="$1"
  if [[ "${url}" == *"${TEST_HOOK_QUERY_PARAM}"* ]]; then
    printf '%s' "${url}"
    return 0
  fi

  if [[ "${url}" == *"?"* ]]; then
    printf '%s&%s' "${url}" "${TEST_HOOK_QUERY_PARAM}"
    return 0
  fi

  printf '%s?%s' "${url}" "${TEST_HOOK_QUERY_PARAM}"
}

extract_session_id_from_url() {
  local url="$1"
  printf '%s\n' "${url}" | sed -nE 's/.*[?&]sessionId=([^&]+).*/\1/p' | head -n 1
}

wait_for_reader_page() {
  local session="$1"
  local max_attempts="${2:-24}"
  local interval_ms="${3:-500}"
  local attempt=1
  local url=""

  while [[ ${attempt} -le ${max_attempts} ]]; do
    url="$(agent-browser --session "${session}" get url 2>/dev/null || true)"
    if [[ "${url}" == *"reader.html"* ]]; then
      printf '%s' "${url}"
      return 0
    fi
    agent-browser --session "${session}" wait "${interval_ms}" >/dev/null || true
    attempt=$((attempt + 1))
  done

  printf '%s' "${url}"
  return 1
}

switch_to_reader_tab() {
  local session="$1"
  local max_attempts="${2:-20}"
  local interval_ms="${3:-500}"
  local attempt=1

  while [[ ${attempt} -le ${max_attempts} ]]; do
    local tabs_output
    tabs_output="$(agent-browser --session "${session}" tab list 2>/dev/null || true)"
    local reader_idx
    reader_idx="$(printf '%s\n' "${tabs_output}" | sed -nE 's/.*\[([0-9]+)\].*reader\.html.*/\1/p' | head -n 1)"
    if [[ -n "${reader_idx}" ]]; then
      agent-browser --session "${session}" tab "${reader_idx}" >/dev/null 2>&1 || true
      local url
      url="$(agent-browser --session "${session}" get url 2>/dev/null || true)"
      if [[ "${url}" == *"reader.html"* ]]; then
        printf '%s' "${url}"
        return 0
      fi
    fi

    agent-browser --session "${session}" wait "${interval_ms}" >/dev/null || true
    attempt=$((attempt + 1))
  done

  return 1
}

trigger_extract_via_test_hook() {
  local session="$1"

  local script
  script="$(cat <<EOS
(async () => {
  const requestId = 'ce-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
  return await new Promise((resolve) => {
    const timeout = setTimeout(() => {
      window.removeEventListener('message', onMessage);
      resolve({ ok: false, error: 'test hook timeout' });
    }, 15000);

    const onMessage = (event) => {
      const data = event?.data;
      if (event.source !== window) {
        return;
      }
      if (!data || data.type !== '${TEST_TRIGGER_RESULT_MESSAGE}' || data.requestId !== requestId) {
        return;
      }

      clearTimeout(timeout);
      window.removeEventListener('message', onMessage);
      resolve(data.result ?? { ok: false, error: 'missing trigger result' });
    };

    window.addEventListener('message', onMessage);
    window.postMessage({ type: '${TEST_TRIGGER_MESSAGE}', requestId }, '*');
    document.dispatchEvent(new CustomEvent('${TEST_TRIGGER_MESSAGE}', { detail: { requestId } }));
  });
})()
EOS
)"

  agent-browser --session "${session}" eval "${script}"
}

wait_for_test_hook_ready() {
  local session="$1"
  local max_attempts="${2:-30}"
  local interval_ms="${3:-500}"
  local attempt=1
  local result=""
  local script="(() => ({ ready: document.documentElement.getAttribute('${TEST_HOOK_READY_ATTR}') === '1' }))()"

  while [[ ${attempt} -le ${max_attempts} ]]; do
    result="$(agent-browser --session "${session}" eval "${script}" 2>/dev/null || true)"
    if [[ "${result}" == *'"ready": true'* ]]; then
      printf '%s' "${result}"
      return 0
    fi
    agent-browser --session "${session}" wait "${interval_ms}" >/dev/null || true
    attempt=$((attempt + 1))
  done

  printf '%s' "${result}"
  return 1
}

read_storage_article_count() {
  local session="$1"
  local script
  script="$(cat <<'EOS'
(async () => {
  const sessionData = chrome.storage.session?.get ? await chrome.storage.session.get(null) : {};
  const localData = chrome.storage.local?.get ? await chrome.storage.local.get(null) : {};
  const keys = Array.from(new Set([...Object.keys(sessionData), ...Object.keys(localData)])).filter((key) => key.startsWith('article:'));
  return { count: keys.length, keys };
})()
EOS
)"
  agent-browser --session "${session}" eval "${script}"
}

close_current_reader_tab() {
  local session="$1"
  local script
  script="$(cat <<'EOS'
(async () => {
  const tab = await new Promise((resolve) => chrome.tabs.getCurrent(resolve));
  if (!tab || typeof tab.id !== 'number') {
    return { ok: false, error: 'missing current tab' };
  }

  await new Promise((resolve, reject) => {
    chrome.tabs.remove(tab.id, () => {
      const message = chrome.runtime.lastError?.message;
      if (message) {
        reject(new Error(message));
        return;
      }
      resolve(true);
    });
  });

  return { ok: true, tabId: tab.id };
})()
EOS
)"
  agent-browser --session "${session}" eval "${script}"
}

run_export_smoke() {
  local session="$1"
  local format="$2"
  local script
  script="$(cat <<EOS
(async () => {
  const button = document.querySelector('[data-format="${format}"]');
  if (!button) {
    return { ok: false, error: 'missing export button' };
  }

  const original = chrome.downloads.download;
  const calls = [];
  try {
    chrome.downloads.download = async (options) => {
      calls.push(options);
      return 1;
    };
  } catch (error) {
    return { ok: false, error: 'failed to stub download: ' + String(error) };
  }

  try {
    button.click();
    const startedAt = Date.now();
    while (Date.now() - startedAt < 30000) {
      const status = document.querySelector('#status')?.textContent || '';
      if (status.includes('导出完成')) {
        return { ok: true, status, calls };
      }
      if (status.includes('导出失败')) {
        return { ok: false, status, calls };
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }

    return {
      ok: false,
      error: 'export timeout',
      status: document.querySelector('#status')?.textContent || '',
      calls
    };
  } finally {
    try {
      chrome.downloads.download = original;
    } catch {}
  }
})()
EOS
)"

  agent-browser --session "${session}" eval "${script}"
}

verify_session_cleanup() {
  local session="$1"
  local reader_url="$2"
  local out_dir="$3"
  local cleanup_result cleanup_body

  cleanup_result="$(close_current_reader_tab "${session}" 2>/dev/null || true)"
  printf '%s\n' "${cleanup_result}" > "${out_dir}/reader-close-result.json"
  agent-browser --session "${session}" wait 1000 >/dev/null || true

  agent-browser --session "${session}" open "${reader_url}" >/dev/null
  agent-browser --session "${session}" wait 1200 >/dev/null || true
  cleanup_body="$(agent-browser --session "${session}" get text body 2>/dev/null || true)"
  printf '%s\n' "${cleanup_body}" > "${out_dir}/cleanup-body.txt"

  if [[ "${cleanup_result}" == *'"ok": true'* ]] && [[ "${cleanup_body}" == *"会话已过期"* ]]; then
    return 0
  fi

  return 1
}

run_case() {
  local index="$1"
  local url="$2"
  local enable_export_smoke="${3:-0}"
  local test_url
  test_url="$(with_test_hook_url "${url}")"
  local case_session="${SESSION}-case-${index}"
  local case_dir="${OUT_DIR}/case-${index}"
  local report_file="${case_dir}/report.txt"
  mkdir -p "${case_dir}"

  echo "===== CASE ${index} =====" | tee "${report_file}"
  echo "URL: ${url}" | tee -a "${report_file}"
  echo "TEST_URL: ${test_url}" | tee -a "${report_file}"
  echo "CASE_SESSION: ${case_session}" | tee -a "${report_file}"

  agent-browser --session "${case_session}" --extension "${EXT_DIR}" open "${test_url}" >/dev/null
  agent-browser --session "${case_session}" wait 3000 >/dev/null || true
  local hook_ready_result
  hook_ready_result="$(wait_for_test_hook_ready "${case_session}" 30 500 2>/dev/null || true)"

  local trigger_result
  trigger_result="$(trigger_extract_via_test_hook "${case_session}" 2>/dev/null || true)"

  local wait_ok=1
  local waited_url=""
  if ! waited_url="$(switch_to_reader_tab "${case_session}" 30 500)"; then
    waited_url="$(wait_for_reader_page "${case_session}" 10 500)" || true
    wait_ok=0
  fi

  local current_url
  current_url="${waited_url:-$(agent-browser --session "${case_session}" get url 2>/dev/null || true)}"
  local title
  title="$(agent-browser --session "${case_session}" get title 2>/dev/null || true)"
  local body_text
  body_text="$(agent-browser --session "${case_session}" get text body 2>/dev/null || true)"
  local storage_result
  storage_result="$(read_storage_article_count "${case_session}" 2>/dev/null || true)"
  local export_result="{\"ok\":true,\"skipped\":true}"

  if [[ "${enable_export_smoke}" == "1" ]]; then
    export_result="$(run_export_smoke "${case_session}" "${EXPORT_SMOKE_FORMAT}" 2>/dev/null || true)"
  fi

  printf '%s\n' "${trigger_result}" > "${case_dir}/trigger-result.json"
  printf '%s\n' "${hook_ready_result}" > "${case_dir}/hook-ready.json"
  printf '%s\n' "${current_url}" > "${case_dir}/current-url.txt"
  printf '%s\n' "${title}" > "${case_dir}/title.txt"
  printf '%s\n' "${body_text}" > "${case_dir}/body.txt"
  printf '%s\n' "${storage_result}" > "${case_dir}/storage-count.json"
  printf '%s\n' "${export_result}" > "${case_dir}/export-result.json"
  agent-browser --session "${case_session}" tab list > "${case_dir}/tabs.txt" || true
  agent-browser --session "${case_session}" snapshot -i > "${case_dir}/snapshot.txt" || true
  agent-browser --session "${case_session}" screenshot --full "${case_dir}/full.png" >/dev/null || true

  local trigger_ok=0
  local status_ok=0
  local cleanup_ok=0
  local export_ok=1
  local hook_ready_ok=0
  local storage_count
  storage_count="$(printf '%s\n' "${storage_result}" | sed -nE 's/.*"count"[[:space:]]*:[[:space:]]*([0-9]+).*/\1/p' | head -n 1)"
  storage_count="${storage_count:-0}"

  if [[ "${hook_ready_result}" == *'"ready": true'* ]]; then
    hook_ready_ok=1
  fi
  if [[ "${trigger_result}" == *'"ok": true'* ]]; then
    trigger_ok=1
  fi
  if [[ ${wait_ok} -eq 1 ]] && [[ "${current_url}" == *"reader.html"* ]] && [[ "${body_text}" == *"正文已加载"* ]]; then
    status_ok=1
  fi
  if [[ "${enable_export_smoke}" == "1" ]] && [[ "${export_result}" != *'"ok":true'* ]] && [[ "${export_result}" != *'"ok": true'* ]]; then
    export_ok=0
  fi
  if verify_session_cleanup "${case_session}" "${current_url}" "${case_dir}"; then
    cleanup_ok=1
  fi

  if [[ ${trigger_ok} -eq 1 ]] && [[ ${status_ok} -eq 1 ]] && [[ ${cleanup_ok} -eq 1 ]] && [[ ${export_ok} -eq 1 ]] && [[ ${storage_count} -le 8 ]]; then
    echo "STATUS: PASS" | tee -a "${report_file}"
    pass_count=$((pass_count + 1))
  else
    echo "STATUS: FAIL" | tee -a "${report_file}"
    if [[ ${trigger_ok} -ne 1 ]]; then
      echo "reason: test hook 未返回 ok=true" | tee -a "${report_file}"
    fi
    if [[ ${hook_ready_ok} -ne 1 ]]; then
      echo "reason: test hook ready 标记未出现，内容脚本可能未注入或未执行" | tee -a "${report_file}"
    fi
    if [[ ${status_ok} -ne 1 ]]; then
      echo "reason: reader 页面未稳定进入正文已加载状态" | tee -a "${report_file}"
    fi
    if [[ ${cleanup_ok} -ne 1 ]]; then
      echo "reason: 关闭 reader 后未确认 session 失效" | tee -a "${report_file}"
    fi
    if [[ ${export_ok} -ne 1 ]]; then
      echo "reason: 导出 smoke 未完成 (${export_result})" | tee -a "${report_file}"
    fi
    if [[ ${storage_count} -gt 8 ]]; then
      echo "reason: article session 缓存条目超出上限 (${storage_count})" | tee -a "${report_file}"
    fi
    fail_count=$((fail_count + 1))
  fi

  agent-browser --session "${case_session}" close >/dev/null 2>&1 || true
  echo "" | tee -a "${report_file}"
}

run_stress_case() {
  local url="$1"
  local test_url
  test_url="$(with_test_hook_url "${url}")"
  local case_session="${SESSION}-stress"
  local case_dir="${OUT_DIR}/stress"
  local report_file="${case_dir}/report.txt"
  mkdir -p "${case_dir}"

  echo "===== STRESS =====" | tee "${report_file}"
  echo "URL: ${url}" | tee -a "${report_file}"
  echo "LOOPS: ${STRESS_LOOPS}" | tee -a "${report_file}"
  echo "CASE_SESSION: ${case_session}" | tee -a "${report_file}"

  agent-browser --session "${case_session}" --extension "${EXT_DIR}" open "${test_url}" >/dev/null
  agent-browser --session "${case_session}" wait 3000 >/dev/null || true

  local loop
  for ((loop = 1; loop <= STRESS_LOOPS; loop += 1)); do
    echo "loop=${loop}" | tee -a "${report_file}"

    local trigger_result
    local hook_ready_result
    hook_ready_result="$(wait_for_test_hook_ready "${case_session}" 30 500 2>/dev/null || true)"
    trigger_result="$(trigger_extract_via_test_hook "${case_session}" 2>/dev/null || true)"
    printf '%s\n' "${hook_ready_result}" > "${case_dir}/loop-${loop}-hook-ready.json"
    printf '%s\n' "${trigger_result}" > "${case_dir}/loop-${loop}-trigger.json"

    local reader_url
    if ! reader_url="$(switch_to_reader_tab "${case_session}" 30 500)"; then
      echo "reason: stress loop ${loop} 未进入 reader 页面" | tee -a "${report_file}"
      fail_count=$((fail_count + 1))
      agent-browser --session "${case_session}" close >/dev/null 2>&1 || true
      return 0
    fi

    local body_text
    body_text="$(agent-browser --session "${case_session}" get text body 2>/dev/null || true)"
    printf '%s\n' "${body_text}" > "${case_dir}/loop-${loop}-body.txt"

    local storage_result
    storage_result="$(read_storage_article_count "${case_session}" 2>/dev/null || true)"
    printf '%s\n' "${storage_result}" > "${case_dir}/loop-${loop}-storage.json"
    local storage_count
    storage_count="$(printf '%s\n' "${storage_result}" | sed -nE 's/.*"count"[[:space:]]*:[[:space:]]*([0-9]+).*/\1/p' | head -n 1)"
    storage_count="${storage_count:-0}"
    local hook_ready_ok=0

    local export_result="{\"ok\":true,\"skipped\":true}"
    if [[ ${loop} -eq 1 ]]; then
      export_result="$(run_export_smoke "${case_session}" "${EXPORT_SMOKE_FORMAT}" 2>/dev/null || true)"
      printf '%s\n' "${export_result}" > "${case_dir}/loop-${loop}-export.json"
    fi

    if [[ "${trigger_result}" != *'"ok": true'* ]] || [[ "${body_text}" != *"正文已加载"* ]] || [[ ${storage_count} -gt 8 ]]; then
      echo "reason: stress loop ${loop} 断言失败" | tee -a "${report_file}"
      if [[ "${hook_ready_result}" != *'"ready": true'* ]]; then
        echo "reason: stress loop ${loop} test hook ready 标记未出现，内容脚本可能未注入或未执行" | tee -a "${report_file}"
      fi
      fail_count=$((fail_count + 1))
      agent-browser --session "${case_session}" close >/dev/null 2>&1 || true
      return 0
    fi
    if [[ ${loop} -eq 1 ]] && [[ "${export_result}" != *'"ok":true'* ]] && [[ "${export_result}" != *'"ok": true'* ]]; then
      echo "reason: stress export smoke 失败 (${export_result})" | tee -a "${report_file}"
      fail_count=$((fail_count + 1))
      agent-browser --session "${case_session}" close >/dev/null 2>&1 || true
      return 0
    fi

    mkdir -p "${case_dir}/loop-${loop}"
    if ! verify_session_cleanup "${case_session}" "${reader_url}" "${case_dir}/loop-${loop}"; then
      verify_session_cleanup "${case_session}" "${reader_url}" "${case_dir}/loop-${loop}" || true
      echo "reason: stress loop ${loop} reader 关闭后未确认 session 清理" | tee -a "${report_file}"
      fail_count=$((fail_count + 1))
      agent-browser --session "${case_session}" close >/dev/null 2>&1 || true
      return 0
    fi

    agent-browser --session "${case_session}" open "${test_url}" >/dev/null
    agent-browser --session "${case_session}" wait 2500 >/dev/null || true
  done

  echo "STATUS: PASS" | tee -a "${report_file}"
  pass_count=$((pass_count + 1))
  agent-browser --session "${case_session}" close >/dev/null 2>&1 || true
}

if [[ "${MODE}" == "stress" ]]; then
  run_stress_case "${URLS[0]}"
else
  case_index=1
  for url in "${URLS[@]}"; do
    export_flag=0
    if [[ ${case_index} -eq 1 ]]; then
      export_flag=1
    fi
    run_case "${case_index}" "${url}" "${export_flag}"
    case_index=$((case_index + 1))
  done
fi

SUMMARY="${OUT_DIR}/summary.txt"
{
  echo "Agent Browser Regression Summary"
  echo "timestamp=${TIMESTAMP}"
  echo "session=${SESSION}"
  echo "mode=${MODE}"
  echo "trigger_mode=${TRIGGER_MODE}"
  echo "loops=${STRESS_LOOPS}"
  echo "pass=${pass_count}"
  echo "fail=${fail_count}"
  echo "output_dir=${OUT_DIR}"
} > "${SUMMARY}"

cat "${SUMMARY}"

if [[ ${fail_count} -gt 0 ]]; then
  exit 2
fi
