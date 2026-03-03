#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXT_DIR="${PROJECT_ROOT}/dist"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
OUT_DIR="${PROJECT_ROOT}/tmp/agent-browser-regression/${TIMESTAMP}"
SESSION="ext-regression-${TIMESTAMP}"
TRIGGER_MODE="content-script-test-hook"
TEST_HOOK_QUERY_PARAM="__ce_test_hook=1"
TEST_TRIGGER_MESSAGE="CONTENT_EXPORTER_TEST_TRIGGER"
TEST_TRIGGER_RESULT_MESSAGE="CONTENT_EXPORTER_TEST_TRIGGER_RESULT"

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

URLS=("$@")
if [[ ${#URLS[@]} -eq 0 ]]; then
  URLS=("${DEFAULT_URLS[@]}")
fi

echo "输出目录: ${OUT_DIR}"
echo "会话: ${SESSION}"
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
  script="$(cat <<EOF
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
  });
})()
EOF
)"

  agent-browser --session "${session}" eval "${script}"
}

run_case() {
  local index="$1"
  local url="$2"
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
  # X 等页面常驻连接会导致 networkidle 永不满足，统一使用固定等待。
  agent-browser --session "${case_session}" wait 3000 >/dev/null || true

  local trigger_result
  trigger_result="$(trigger_extract_via_test_hook "${case_session}" 2>/dev/null || true)"

  local before_shortcut_url
  before_shortcut_url="$(agent-browser --session "${case_session}" get url 2>/dev/null || true)"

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

  printf '%s\n' "${before_shortcut_url}" > "${case_dir}/before-shortcut-url.txt"
  printf '%s\n' "${trigger_result}" > "${case_dir}/trigger-result.json"
  printf '%s\n' "${current_url}" > "${case_dir}/current-url.txt"
  printf '%s\n' "${title}" > "${case_dir}/title.txt"
  printf '%s\n' "${body_text}" > "${case_dir}/body.txt"
  agent-browser --session "${case_session}" tab list > "${case_dir}/tabs.txt" || true
  agent-browser --session "${case_session}" snapshot -i > "${case_dir}/snapshot.txt" || true
  agent-browser --session "${case_session}" screenshot --full "${case_dir}/full.png" >/dev/null || true

  local ok=0
  local trigger_ok=0
  if [[ "${trigger_result}" == *'"ok": true'* ]]; then
    trigger_ok=1
  fi

  if [[ ${trigger_ok} -eq 1 ]] && [[ ${wait_ok} -eq 1 ]] && [[ "${current_url}" == *"reader.html"* ]] && [[ "${body_text}" == *"正文已加载"* ]]; then
    ok=1
  fi

  if [[ ${ok} -eq 1 ]]; then
    echo "STATUS: PASS" | tee -a "${report_file}"
    pass_count=$((pass_count + 1))
  else
    echo "STATUS: FAIL" | tee -a "${report_file}"
    if [[ ${trigger_ok} -ne 1 ]]; then
      echo "reason: test hook 未返回 ok=true，可能内容脚本未加载或触发失败" | tee -a "${report_file}"
    fi
    if [[ ${wait_ok} -ne 1 ]]; then
      echo "reason: 未在限定时间内进入 reader 页面 URL" | tee -a "${report_file}"
    fi
    if [[ "${current_url}" != *"reader.html"* ]]; then
      echo "reason: 当前 URL 不是 reader 页面 (${current_url})" | tee -a "${report_file}"
    fi
    if [[ "${body_text}" != *"正文已加载"* ]]; then
      echo "reason: 页面正文状态文案异常，可能提取失败或会话未建立" | tee -a "${report_file}"
    fi
    fail_count=$((fail_count + 1))
  fi

  agent-browser --session "${case_session}" close >/dev/null 2>&1 || true

  echo "" | tee -a "${report_file}"
}

case_index=1
for url in "${URLS[@]}"; do
  run_case "${case_index}" "${url}"
  case_index=$((case_index + 1))
done

SUMMARY="${OUT_DIR}/summary.txt"
{
  echo "Agent Browser Regression Summary"
  echo "timestamp=${TIMESTAMP}"
  echo "session=${SESSION}"
  echo "trigger_mode=${TRIGGER_MODE}"
  echo "pass=${pass_count}"
  echo "fail=${fail_count}"
  echo "output_dir=${OUT_DIR}"
} > "${SUMMARY}"

cat "${SUMMARY}"

if [[ ${fail_count} -gt 0 ]]; then
  exit 2
fi
