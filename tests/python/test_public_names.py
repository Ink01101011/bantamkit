"""The names every module offers: each `__all__` against a literal.

A name that appears or goes without a change here is red. Every module of the package is listed.
"""

from __future__ import annotations

import importlib
from pathlib import Path

import pytest

import bantamkit

NAMES = {
    "bantamkit": (
        "APIError Agent AgentResult BantamError CONFIGS CritiqueExhausted CritiqueGate "
        "FileAccessGraph GroundedCritiqueGate LoopGuard MaxTurnsExceeded Memory MemoryStore "
        "Message ModelClient OpenAICompatible Response Rubric StructuredOutputError Tool ToolCall "
        "ToolDef TransportError Usage extract_json format_report load_rubric render_evidence "
        "run_suite structured"
    ),
    "bantamkit._argparse312": (
        "Action ArgumentDefaultsHelpFormatter ArgumentError ArgumentParser ArgumentTypeError "
        "BooleanOptionalAction FileType HelpFormatter MetavarTypeHelpFormatter Namespace "
        "ONE_OR_MORE OPTIONAL PARSER REMAINDER RawDescriptionHelpFormatter RawTextHelpFormatter "
        "SUPPRESS ZERO_OR_MORE"
    ),
    "bantamkit._codecs312": "CODEC_ALIASES_312 CODEC_MODULES_312",
    "bantamkit._compiled": "fill_tables_under_a_lock",
    "bantamkit._htmlparser312": "HTMLParser",
    "bantamkit._httpx_transport": "HttpxTransport open_http",
    "bantamkit._launch": "HOSTED holds_the_folder named_by_m",
    "bantamkit._mcp_args": "bind",
    "bantamkit._mcp_command": "at_terminal build_memory err out run",
    "bantamkit._mcp_entries": "OwnPrompt OwnTemplate OwnTool own_prompt own_template own_tool",
    "bantamkit._mcp_identity": (
        "INSTALL_SHAPES Install SERVER_NAME build_identity current_install pack_file_count"
    ),
    "bantamkit._mcp_runner": "MCP_TOOLS answer tool_host",
    "bantamkit._mcp_server": "Server",
    "bantamkit._mcp_surface": ("get_prompt prompt_list read_resource resource_templates tool_list"),
    "bantamkit._stdstreams": "give_up open_standard_streams",
    "bantamkit.agent": (
        "Agent AgentResult BantamError MaxTurnsExceeded ToolDef coerce_arguments "
        "declared_arguments handler_accepts json_type_of mistyped_arguments response_format_for "
        "select_declared_arguments"
    ),
    "bantamkit.assets": (
        "AssetNotFound assets_root load_lang load_schema load_skill load_tool load_tool_asset"
    ),
    "bantamkit.budget": "TokenBudget",
    "bantamkit.client": (
        "ADDRESS_REFUSAL APIError API_KEY_REFUSAL BASE_URL_REFUSAL BODY_SNIPPET BantamError "
        "MEASURED Message ModelClient OpenAICompatible PROXY_REFUSALS Response "
        "TRUNCATING_FINISH_REASONS Tool ToolCall TransportError UNCHECKED UNREPORTED Usage VOID"
    ),
    "bantamkit.contract": (
        "ContractParseError PATTERN_BUDGET_MS PyJsonSchemaUnsupported REQUIRED_KEYS "
        "bantamkit_read_unknown_part critique_feedback document_error document_manifest "
        "document_offset_past_end document_page document_paste document_unknown extract_json "
        "json_answer_retry load_contract loop_note loop_warn parse_error_message render_evidence "
        "schema_error schema_instruction schema_retry_feedback tool_argument_types tool_arguments "
        "tool_failed validation_error_message"
    ),
    "bantamkit.criticreplay": (
        "ARTIFACT_WRITE_EXIT Case GUARD_DECISION_RULE GUARD_MODES GUARD_VIOLATION_EXIT "
        "GuardedFamily GuardedReplay IN_MEMORY_REF Manifest PerturbationError Point READINGS "
        "READING_RULES REFUSAL_EXIT RENDER_FAILURE_EXIT ReplayRow RubricVariant RunResult "
        "USAGE_EXIT Verdict apply_point cell_guard_violations exit_status guard_table guard_union "
        "guarded_family load_cases load_manifest main materialize_manifest moved_words "
        "normalize_whitespace parse_rubric_arg payload_shas_recorded "
        "point_admissibility_violations render_prompt replay_scores replay_verdicts "
        "rubric_arg_shape_problem rubric_label_collision_problem run "
        "substitution_pair_moved_words summarize whole_text_moved_words"
    ),
    "bantamkit.critique": (
        "BantamError CritiqueExhausted CritiqueGate GroundedCritiqueGate Rubric load_rubric "
        "render_evidence"
    ),
    "bantamkit.docmanifest": ("document_no_rows manifest_entries package_entries render_manifest"),
    "bantamkit.docread": (
        "Container DEFAULT_ROW_LIMIT DUPLICATE_CELL Document DocumentReadError "
        "HTML_UNESCAPE_BOUNDED NS_R NS_S NS_W OMIT_BLANK_ROWS OMIT_DUPLICATE_CELL OMIT_MEDIA "
        "OMIT_NUMBER_FORMAT OMIT_SIZE_CAP OMIT_UNMAPPED OMIT_UNPLACED_CELL OMIT_UNREAD_PAGE "
        "OMIT_UNREAD_TAIL Omission PAGE_MAX_BYTES PAGE_MAX_ROWS Page Part SUFFIX_KINDS SUPPORTED "
        "TEXTUTIL TEXTUTIL_SUPPORTED TEXTUTIL_TIMEOUT TEXT_MAX_BYTES UNPLACED_RANGE "
        "UNPLACED_SHAPE XLSX_MAX_COLUMNS XLSX_MAX_TEXT_BYTES ZIP_MEMBER_MAX_BYTES extract "
        "extract_docx extract_html extract_mhtml extract_pdf extract_text extract_textutil "
        "extract_xlsx html_rows page sniff textutil_path"
    ),
    "bantamkit.evalrun": (
        "ANSWER_CLAIM_PREFIX Agent BUDGET_CONFIGS BUILTIN_TOOLS CONFIGS CONFIG_CHOICES "
        "CritiqueGate DOCUMENT_COLUMN_KINDS DOCUMENT_PAGE_MAX_BYTES DOCUMENT_PAGE_MAX_ROWS "
        "DOCUMENT_PAGE_ROW_LIMIT DOCUMENT_SUFFIXES DocumentFixture DocumentSetupError "
        "EvalConfigError FileAccessGraph GRAPH_CONFIGS GUARD_CONFIGS GroundedCritiqueGate "
        "JsonAnswerGate KEYED_SCORING_KINDS LoopGuard MIRROR_CONFIGS Memory MemoryStore OUTCOMES "
        "OpenAICompatible PASTE_CONFIGS PASTE_MAX_BYTES QUESTION_EXEMPT_PREFIX READER_CONFIGS "
        "SchemaGate TRACE_SCORING_KINDS TaskResult TokenBudget TrackingClient "
        "UNKEYED_SCORING_KINDS UnaskedAnswerError UncheckedAnswerError WORKSPACE_TOOLS "
        "build_document check_expected_against_corpus check_question_against_prompt "
        "classify_outcome contains_term document_dir effective_config format_report lf_stdio "
        "load_tasks main materialise_documents request_wire_bytes run_seed run_suite run_task "
        "score_output validate_document_entry"
    ),
    "bantamkit.eventlog": (
        "CAP_BYTES DEFAULT_RELATIVE_PATH EVENT_LOG_ENV EventLog SCHEMA_VERSION default_path "
        "encode_record format_timestamp resolve_path"
    ),
    "bantamkit.filegraph": "FileAccessGraph FileRead ReadAccounting",
    "bantamkit.hookadapter": (
        "CHECKPOINT_LINE_MAX COMPACT_AT COMPACT_TO HEAD_CUT HEAD_SHORT HookRun MIRROR_TOOLS "
        "NATIVE_EXPORT_MAX NATIVE_INDEX NATIVE_INDEX_BYTES_MAX NATIVE_NAME_RE NATIVE_OVERRIDE_ENV "
        "NATIVE_SECTION NativeExport NativeMemory PRECOMPACT_FILES_MAX PRECOMPACT_STDOUT_MAX "
        "PROMPT_INJECT_MAX PROMPT_MIN_CHARS SESSION_INJECT_MAX STOP_NUDGE_MIN_TOOL_CALLS "
        "TAIL_BYTES log_hook_failure native_memory_dir run_hook"
    ),
    "bantamkit.hooknative": (
        "NATIVE_EXPORT_MAX NATIVE_INDEX NATIVE_INDEX_BYTES_MAX NATIVE_NAME_RE NATIVE_OVERRIDE_ENV "
        "NATIVE_SECTION NativeExport NativeMemory native_memory_dir"
    ),
    "bantamkit.hostinstall": (
        "ENTRY HOOK_EVENTS HOOK_MARKER_KEY HOOK_MARKER_VALUE HOOK_TIMEOUT HOSTS "
        "HookConsentUnavailable HookDeclined InstallError claude_settings_path config_key "
        "entry_for has_bantamkit_hooks hook_command host_config_path install install_hooks "
        "remove_hooks this_command"
    ),
    "bantamkit.loopguard": "LoopGuard",
    "bantamkit.mcpreport": (
        "DEFAULT_WINDOW_MS Event EventScan FOLLOW_UP_OUTCOMES HOST_LOG_DIRNAME HOST_LOG_ROOT_ENV "
        "HostCall HostRecord HostScan Join REPORT_VERSION build_report default_host_log_root "
        "escape_ascii format_timestamp host_log_files join pair_calls parse_event_line "
        "parse_host_line parse_timestamp render resolve_event_log_path resolve_host_log_root "
        "scan_event_log scan_host_log"
    ),
    "bantamkit.mcpserver": (
        "Condition INSTALL_SHAPES Install SERVED_PROMPTS SERVED_RESOURCE_TEMPLATES SERVER_NAME "
        "STATUS_NAME STATUS_PROMPT_DESCRIPTION STATUS_PROMPT_TAIL STATUS_PROMPT_TITLE "
        "build_identity build_server current_install degraded_conditions degraded_notice main "
        "status_report"
    ),
    "bantamkit.mcpstdio": "lone_surrogate_argument serve_stdio",
    "bantamkit.memory": (
        "ArchivedFact BANTAMKIT_GITIGNORE_TEXT BodyDiff CompactOutcome CompactResult "
        "DEFAULT_INDEX_BUDGET DivergenceReport DreamMerge DreamOutcome DreamResult Fact "
        "INDEX_PRESSURE_PERCENT MEMORY_DIR_ENV Memory MemoryBudgetExceeded MemoryStore "
        "MemoryValidationError RECALL_MIN_SCORE_RATIO RecallOutcome SaveOutcome SaveResult "
        "SimilarPair StoreBinding StoredFact Superseded UnparseableFact bantamkit_store_root "
        "compare_stores discover_project_store dream ensure_bantamkit_gitignore native_store_root "
        "parse_fact read_store resolve_project_store undegraded_index_ceiling"
    ),
    "bantamkit.memory.__main__": "main",
    "bantamkit.memory.component": (
        "CompactOutcome DreamOutcome Memory RecallOutcome SaveOutcome normalize_name"
    ),
    "bantamkit.memory.divergence": (
        "ABSENT BodyDiff DescriptionDiff DivergenceReport INDEX_CANDIDATE_NAMES NATIVE_ROOT_ENV "
        "PRESENT StoreAvailability StoredFact UNREADABLE UnparseableFact "
        "bantamkit_store_availability bantamkit_store_root compare_stores native_store_root "
        "parse_fact read_store store_availability"
    ),
    "bantamkit.memory.dream": (
        "DateHit DreamMerge DreamResult PROFILE_LAYER PROJECT_LAYER SUPERSEDED_HEADING "
        "SimilarPair Superseded absolutise block_key claim_slot collapse dream merge_bodies "
        "merge_descriptions merge_links split_blocks union_keywords"
    ),
    "bantamkit.memory.factcodec": (
        "fact_text held_fact_text held_frontmatter held_meta held_values load_frontmatter "
        "native_value safe_load"
    ),
    "bantamkit.memory.layers": (
        "CONFIG_NAME MEMORY_DIR_ENV MemoryValidationError PROJECT_STORE StoreBinding count_facts "
        "discover_project_store load_grants resolve_project_store tab_sentence"
    ),
    "bantamkit.memory.native": "NATIVE_INDEX NATIVE_LAYER NativeStore",
    "bantamkit.memory.queries": (
        "BODY_EXCERPT LIST_LIMIT MAX_QUERIES MAX_QUERY_CHARS MemoryValidationError QUERIES_DIR "
        "Row SIDECAR_VERSION TERMS_SUFFIX TERMS_VERSION WRITE_FAILED check_queries fact_sha "
        "layer_terms qdoc read_sidecar sidecar_path status_line terms_path write_entries"
    ),
    "bantamkit.memory.retrieval": (
        "BM25F BM25_B BM25_K1 Bm25fScorer Candidate Columns Doc FIELD_BOOST GATE_FLOOR GATE_RATIO "
        "QUERY_WEIGHT QueryScorer SCORE_ROUND STALE_WORDS Scorer W_CONTEXT W_FLOOR W_FRESH_DEMOTE "
        "W_TYPE W_TYPE_OTHER W_USAGE bm25_pooled bm25_postings bm25_rows bm25_scores "
        "bm25_segments doc_terms gate length_of query_terms rank rank_columns stale strip_nospace "
        "tokenize_v2 weight weight_of"
    ),
    "bantamkit.memory.skills": (
        "KEYWORDS_KEY Offer SKILL_LAYER SKILL_TYPE SkillStore TRIGGERS_DEFAULT TRIGGERS_ENV "
        "TRIGGERS_KEY TRIGGERS_TOP keywords_of promoted_names skill_roots triggers_enabled "
        "triggers_of"
    ),
    "bantamkit.memory.store": (
        "ArchivedFact BANTAMKIT_GITIGNORE_TEXT CompactResult DEFAULT_INDEX_BUDGET DONE_WORDS "
        "DUPLICATE_JACCARD DURABLE_TYPES Fact INDEX_PRESSURE_PERCENT MIN_RATIO_RANGE "
        "MemoryBudgetExceeded MemoryStore MemoryValidationError MergeResult NAME_MAX_CHARS "
        "NAME_RE NOT_WRITABLE_ERRNOS OUTCOME_TYPES OWNED_KEYS Pool RECALL_MIN_SCORE_RATIO "
        "SaveResult VALID_OUTCOMES VALID_STATUSES VALID_TYPES bantamkit_dir_for "
        "ensure_bantamkit_gitignore load_frontmatter lone_surrogate pick_hits pool_of "
        "pool_without pooled_ranking tokens undegraded_index_ceiling utc_now well_formed "
        "well_formed_frontmatter well_formed_value"
    ),
    "bantamkit.memory.usage": (
        "LEDGER_FOLD_LINES LOCK_POLL_MS LOCK_STALE_MS LOCK_WAIT_MS USAGE_HALF_LIFE_DAYS "
        "UsageLedger WEIGHT_MAX missed_writes os_realpath reduce_usage seed_ts status_line "
        "store_id"
    ),
    "bantamkit.pdfread": "PdfError PdfPage PdfText read_pdf",
    "bantamkit.pricing": (
        "CURRENCY MAX_SAFE_INT MICROS_PER_UNIT PRICES_ENV PRICE_SCHEMA_VERSION PriceTableError "
        "RATE_UNIT TOKENS_PER_RATE_UNIT TOKEN_CLASSES decode_price_json format_micros "
        "load_price_table price_table_path price_tokens validate_price_table"
    ),
    "bantamkit.profile": "BantamError REQUIRED default default_float load_profile",
    "bantamkit.replynative": (
        "CORE_MAX INJECT_MAX LANG_ENV Mode NATIVE_ENV PACK_MAX Plan RAW_LANG_MAX STATE_FILE "
        "classify frame mode plan status_line"
    ),
    "bantamkit.repomap": (
        "DAMPING DEFAULT_BUDGET Definition ITERATIONS MAX_DEFINITIONS_PER_FILE MAX_FILE_BYTES "
        "MIN_REFERENCE_LENGTH OMIT_BUDGET OMIT_NO_DEFINITIONS OMIT_PER_FILE_CAP OMIT_SIZE_CAP "
        "OMIT_UNKNOWN_LANGUAGE OMIT_UNREACHABLE OMIT_UNREADABLE Omission REFERENCE_DF_MAX_DEN "
        "REFERENCE_DF_MAX_NUM RankedFile RepoMap SCORE_SCALE SKIP_DIRS build_graph language_of "
        "pagerank reference_names repo_map scan_definitions select_definitions strip_noncode "
        "walk_sources"
    ),
    "bantamkit.selfupdate": (
        "AHEAD COMMAND_FAILED COMPARISON DEFAULT_TIMEOUT_SECONDS DISTRIBUTION NOT_A_VERSION "
        "NOT_INSTALLED NOT_JSON NO_INSTALLED_VERSION NO_OUTPUT NO_RECORDED_ROUTE NO_ROUTE "
        "NO_VERSION_FIELD Origin PRINTED PROGRAM RESTART ROUTES SHAPE_UNKNOWN STAMP TIMED_OUT "
        "UNREACHABLE UPDATED UPDATING UP_TO_DATE UpdateRefused compare_versions fetch_index "
        "index_command installed_version latest_from_index_payload record_update run_installer "
        "run_update update upgrade_command"
    ),
    "bantamkit.skillaudit": (
        "Audit BACKSLASH BAD_NO_BLOCK BAD_NO_DESCRIPTION BAD_UNTERMINATED CHECK_FAMILIES "
        "DOUBLE_ESCAPES FINDING_ORDER FRONTMATTER_FENCE Finding KEY_DESCRIPTION KEY_NAME "
        "KEY_ROUTER KIND_FRONTMATTER KIND_NAME_MISMATCH KIND_NEVER_INVOKED KIND_OVER_BUDGET "
        "KIND_SHARED_PHRASE OMISSION_ORDER OMIT_DUPLICATE OMIT_NOT_ENABLED OMIT_STALE_VERSION "
        "OMIT_UNPARSED OMIT_UNREADABLE Omission PLUGIN_PATH_SEGMENTS SCALAR_QUOTES SEVERITY "
        "SKILLS_SEGMENT SKILL_FILE SkillAuditError TRUE_VALUES VERSION_PATH_SEGMENTS audit "
        "audit_roots phrases scan_roots unwrap_scalar"
    ),
    "bantamkit.skilldraft": (
        "Cancelled DRAFTER_ENDPOINT DRAFTER_HOST DRAFTER_SAMPLING DRAFTS_LOG DRAFT_DIR "
        "DRAFT_INSTRUCTIONS DRAFT_SYSTEM DraftOutcome EVIDENCE_PROMPT_CHARS EndpointDrafter "
        "GateResult HostAgentDrafter IMPROVE_NARROW IMPROVE_SYSTEM IMPROVE_TAIL IMPROVE_WIDEN "
        "LLM_MODEL_ENV LLM_URL_ENV SamplingDrafter TUNE_KINDS TUNE_NARROW TUNE_WIDEN Unreachable "
        "active_drafter bundle bundle_json default_chain draft drafts_log endpoint_config "
        "evidence_ids gate improve improve_bundle improve_check improve_prompt prompt "
        "prompt_sha256 splice_description target_root unfence"
    ),
    "bantamkit.skillfile": (
        "ABSENT_MARKER BODY_MAX_LINES DESC_MAX GENERIC_NAMES HASH_KEY KEY_PREFIX NAME_MAX "
        "SKILL_FILE STATE_NAME STATE_VERSION SkillDoc SkillFileError TEMP_TRIES backup_absent "
        "backup_dir backup_root backup_stamp body_lines canonical_hash has_steps history_add "
        "is_edited parse_skill project_skills_root read_state render replace_dir_atomic "
        "rewrite_dir_atomic skills_root stamp state_bytes state_path undo update_state validate "
        "write_dir_atomic write_state yaml_quote"
    ),
    "bantamkit.skillhost": (
        "ClaudeCodeAdapter DAY_MS Gathered HOST_CLAUDE_CODE HOST_NONE NullAdapter "
        "PLUGIN_PATH_SEGMENTS SKILLS_SEGMENT SKILL_FILE SKILL_TOOL USAGE_DAYS UsageScan "
        "count_skill_usage known_skills select_adapter"
    ),
    "bantamkit.skillinstall": (
        "AUTO_DATES_KEEP AUTO_ENV AUTO_FROM AUTO_LIVE_MAX AUTO_PER_DAY AUTO_SAID_OFF AUTO_SAID_ON "
        "CORRECTED DAY_MS EVIDENCE_FILE EVIDENCE_PROJECT_CHARS EVIDENCE_USER_CHARS "
        "FALSE_FIRE_TUNE GENERATED_BY HISTORY_DIR ITEM_KINDS InstallError Installed JUDGE_USES "
        "KEYWORDS_MAX LEVEL_PROJECT LEVEL_USER MISS_TUNE PITFALLS PITFALL_CHARS PROBATION_DAYS "
        "STEPS TOGETHER_SESSIONS TOGETHER_SHARE TRIGGERS_ENV TRIGGERS_KEY TUNE_MIN_INJECTS "
        "VERDICT_KEPT VERDICT_ROLLED_BACK VERSION_KINDS append_to_section apply_text auto_enabled "
        "auto_step draft_entry edited_by_hand evidence_ids evidence_markdown improve_step install "
        "install_root judge_step live_auto new_version next_step_number pitfall_line "
        "probation_step skill_diff skill_text split_halves split_offers stats_step triggers_step "
        "undo"
    ),
    "bantamkit.skillmine": (
        "AUTO_FACTOR BASH_TOOL CACHE_NAME CACHE_VERSION CORRECTIONS CUT_TAGS Cluster DAY_MS "
        "EVENTS_KEEP EVIDENCE_PROMPT_CHARS HOOK_LOG INTERRUPT KEYWORDS_TOP KEYWORD_DF_MAX "
        "LABEL_STOPWORDS LABEL_STOPWORDS_EN LEVEL_PROJECT LEVEL_USER MINE_DAYS MinerCache "
        "NGRAM_SIZES PATH_KEYS PATH_TOOLS PENDING_MAX PROPOSALS_NAME PROPOSALS_VERSION Phrase "
        "Piece ProposalsError REJECT_FACTOR SESSION_BAR SHIFTWORK_BAR SIM_MIN SIM_WEIGHTS "
        "SOURCE_SESSION SOURCE_SHIFTWORK STATUSES STEP_SHARE Signature TRIGGERS_TOP "
        "TRIGGER_DF_MAX TRIGGER_SHARE TRIGGER_SIZES USE_KINDS clean_prompt cluster "
        "cluster_triggers commit_subject daily doc_freq draft_candidate error_name "
        "improve_sources is_correction match_previous meets mine miner_pieces ngrams "
        "phrase_doc_freq phrases promote_uses prompt_phrases proposals proposals_bytes "
        "proposals_path read_proposals repo_key session_pieces session_tops shiftwork_pieces "
        "signature similarity skill_uses status_line tokenize_label use_counts write_proposals"
    ),
    "bantamkit.skillpromote": (
        "BUDGET_DEFAULT BUDGET_ENV CANDIDATE_LABEL MODE_COPY MODE_SYMLINK NO_RIGHT PROMOTE_DAYS "
        "PROMOTE_USES PromoteError PromoteResult Symlink WIN_PRIVILEGE catalogue_bytes demote "
        "link_path promote promote_step record_refusal refresh_copy skill_budget tree_hash"
    ),
    "bantamkit.skillpropose": (
        "ACTIONS ARGUMENTS COMMAND EMPTY HANDOFF_DIR LINE_MAX_BYTES SAMPLING_MAX_TOKENS "
        "SKILL_PROPOSE_NAME SKILL_PROPOSE_PROMPT_DESCRIPTION SKILL_PROPOSE_PROMPT_TITLE "
        "event_item handoff_path render render_line render_list session_line"
    ),
    "bantamkit.skillreport": (
        "COMMAND GATHER_FAILED GENERATED_KEY LINE_MAX_BYTES NOT_APPLIED NO_ROOTS OWN_PROJECT "
        "OWN_USER SKILL_AUDIT_PROMPT_TAIL STATE_NAME STATE_VERSION build_record daily own_roots "
        "propose read_state render_line render_report run_live session_line state_path "
        "status_line surface_key surfaceable"
    ),
    "bantamkit.statusline": (
        "ABSENT ACTIVE ADVERSE DEGRADED ELLIPSIS EMPTY OFF OUTCOMES Reading SEP SURPRISE "
        "TAIL_BYTES UNKNOWN UNREADABLE WIDTH WINDOW columns parse probe read_tail render "
        "status_line summarise"
    ),
    "bantamkit.stdlib312": (
        "codec_decode codec_module json_loads json_raw_decode nt_isabs path_exists path_is_dir "
        "path_is_file path_resolve path_suffix pattern_error_kind pin_datetime_error "
        "pin_datetime_text pin_json_error re_search win_is_absolute without_nonboundary"
    ),
    "bantamkit.storage": (
        "COLD_VERSION ColdIndex ColdIndexError FULL_REFRESH_EVERY_S HotIndex INDEX_DIR_ENV "
        "INDEX_VERSION LOCK_POLL_MS LOCK_STALE_MS LOCK_WAIT_MS LogSegment RETENTION_ENV "
        "ROTATE_BYTES SHARDS dumps_line exclusive rewrite_held run_retention shard_of "
        "status_lines write_over"
    ),
    "bantamkit.storage.coldindex": "COLD_VERSION ColdIndex ColdIndexError",
    "bantamkit.storage.hotindex": (
        "DUPLICATE FAMILIES FULL_REFRESH_EVERY_S HEAD_KEYS HotIndex INDEX_DIR_ENV INDEX_VERSION "
        "Kind Result SEG SHARDS TAIL_KEYS decode dumps encode head_text no_gc sha16 shard_of"
    ),
    "bantamkit.storage.lock": "LOCK_POLL_MS LOCK_STALE_MS LOCK_WAIT_MS exclusive",
    "bantamkit.storage.logsegment": ("LogSegment ROTATE_BYTES dumps_line rewrite_held write_over"),
    "bantamkit.storage.retention": (
        "JOB_DAYS LEDGER_DAYS LOG_DAYS RETENTION_ENV SEARCH_MAX SKILL_AUDIT_ENV STATE_NAME TTL_S "
        "audit_enabled bundle_bytes child_main due enabled hook_log_reducer job_doc maybe_spawn "
        "now_stamp parse_now retention_fs run_retention search_archived shiftwork_cold state_path "
        "sync_jobs"
    ),
    "bantamkit.storage.tiers": (
        "current_cwd hook_tier host_data_tier index_lines log_lines retention_line settings_paths "
        "status_lines tier_line tiers touch_line"
    ),
    "bantamkit.structured": (
        "BantamError JsonAnswerGate StructuredOutputError extract_json structured"
    ),
    "bantamkit.textutil": "truncate truncate_counted",
    "bantamkit.tokenledger": (
        "Ledger MAX_SAFE_INT OMISSION_ORDER OMIT_DUPLICATE_REQUEST OMIT_MALFORMED_USAGE "
        "OMIT_NOT_ASSISTANT OMIT_NOT_OBJECT OMIT_NO_REQUEST_ID OMIT_NO_SESSION OMIT_NO_USAGE "
        "OMIT_UNDECODABLE OMIT_UNPARSED Omission Session TOKEN_CLASSES TRANSCRIPT_SUFFIX "
        "TokenLedgerError read"
    ),
    "bantamkit.touch": (
        "COMPACT_FILES CONTEXT_WEAK_SHARE FILE_AMBIGUOUS FILE_NOT_IN_REPO FILE_NO_FACTS "
        "FILE_UNKNOWN FileSet GIT_MAX_BUFFER GIT_PATHEXT_DEFAULT GIT_PROBE_FILE "
        "GIT_PROBE_TIMEOUT_TTL_S GIT_PROBE_TTL_S GIT_TIMEOUT_MS GRAPH_VERSION QUERY_IGNORED "
        "RECALL_NEEDS_QUERY_OR_FILE REF_RE Repo SUMMARY_COMMITS SUMMARY_COMMIT_GRACE_S "
        "SUMMARY_FILES SUMMARY_MAX SUMMARY_SUBJECT_MAX TOUCH_LOG_CAP_BYTES "
        "TOUCH_LOG_FOLD_TARGET_BYTES TOUCH_N_CAP TOUCH_OPS TOUCH_TAIL_BYTES TOUCH_WINDOW "
        "TouchContext TouchGraph TouchLog VIA_ENV VIA_MAX WEAK_SPAN WEAK_TS_MAX age_text "
        "bound_body build_strong build_weak cap_bytes changed compact_line context_weights "
        "current_seq extract_refs fact_refs find_repo fold_cutoff git git_on_path head_print "
        "history_line last_session_line linked_names load_turn ls_files next_seq previous_session "
        "relpath renames repo_id resolve_ref save_turn shift_ts shortest_suffix snapshot "
        "touch_reducer uncommitted_count use_names via_enabled via_label via_pick window"
    ),
    "bantamkit.touch.bashturn": "changed load_turn save_turn snapshot",
    "bantamkit.touch.context": (
        "CONTEXT_WEAK_SHARE TOUCH_WINDOW TouchContext VIA_ENV VIA_MAX VIA_ON context_weights "
        "via_enabled via_label via_pick window"
    ),
    "bantamkit.touch.graph": (
        "GRAPH_VERSION TouchGraph WEAK_SPAN WEAK_TS_MAX build_strong build_weak sha16_text"
    ),
    "bantamkit.touch.log": (
        "AGENT_ID TOUCH_LOG_CAP_BYTES TOUCH_LOG_FOLD_TARGET_BYTES TOUCH_N_CAP TOUCH_OPS "
        "TOUCH_TAIL_BYTES TouchLog USE_HEADER agent_of bound_body current_seq fold_cutoff "
        "is_agent_id next_seq touch_reducer use_names"
    ),
    "bantamkit.touch.recallfile": (
        "AMBIGUOUS_SHOWN FILE_AMBIGUOUS FILE_NOT_IN_REPO FILE_NO_FACTS FILE_UNKNOWN QUERY_IGNORED "
        "RECALL_NEEDS_QUERY_OR_FILE ambiguous history_line last_touch linked_names normalize_file"
    ),
    "bantamkit.touch.refs": (
        "FileSet REF_RE RENAME_HOPS URL_RE extract_refs fact_refs resolve_ref shortest_suffix"
    ),
    "bantamkit.touch.repo": (
        "GIT_MAX_BUFFER GIT_PATHEXT_DEFAULT GIT_PROBE_FILE GIT_PROBE_TIMEOUT_TTL_S "
        "GIT_PROBE_TTL_S GIT_TIMEOUT_MS Repo find_repo git git_on_path head_print ls_files "
        "relpath renames repo_id"
    ),
    "bantamkit.touch.summary": (
        "COMPACT_FILES SUMMARY_COMMITS SUMMARY_COMMIT_GRACE_S SUMMARY_FILES SUMMARY_MAX "
        "SUMMARY_SUBJECT_MAX age_text cap_bytes compact_line last_session_line previous_session "
        "shift_ts uncommitted_count"
    ),
    "bantamkit.updatecheck": (
        "KEY PROGRAM RECORD_DIR RECORD_NAME SOURCE_ABSENT SOURCE_RECORD SOURCE_UNREADABLE STATES "
        "STATE_AHEAD STATE_AVAILABLE STATE_CURRENT STATE_NEVER STATE_UNREADABLE UPDATE_AHEAD "
        "UPDATE_AVAILABLE UPDATE_CURRENT UPDATE_NEVER UPDATE_UNREADABLE UpdateStatus decide "
        "load_record read_record record_path update_command update_line update_status"
    ),
    "bantamkit.workflowtools": "run_workflow_tool workflow_port",
    "bantamkit.workplan": "plan touches_refusal",
}


def _modules() -> list[str]:
    root = Path(bantamkit.__file__).parent
    found = []
    for path in root.rglob("*.py"):
        parts = list(path.relative_to(root).with_suffix("").parts)
        if parts[0] == "_generated":
            continue
        if parts[-1] == "__init__":
            parts.pop()
        found.append(".".join(["bantamkit", *parts]))
    return sorted(found)


def test_every_module_is_listed() -> None:
    assert _modules() == sorted(NAMES)


@pytest.mark.parametrize("module", sorted(NAMES))
def test_all_is_the_listed_names(module: str) -> None:
    listed = importlib.import_module(module).__all__
    assert sorted(listed) == sorted(NAMES[module].split())
    assert len(set(listed)) == len(listed)
    assert [name for name in listed if name.startswith("_")] == []


@pytest.mark.parametrize("module", sorted(NAMES))
def test_a_star_import_binds_exactly_those_names(module: str) -> None:
    bound: dict[str, object] = {}
    exec(f"from {module} import *", bound)  # raises for a listed name that does not exist
    del bound["__builtins__"]
    assert sorted(bound) == sorted(NAMES[module].split())


def test_the_hot_index_has_one_family_of_parts(tmp_path: Path) -> None:
    """`shard_path` stays; the family `words` is gone, and the refusal names what was asked for."""
    from bantamkit.storage import HotIndex

    hi = HotIndex(tmp_path, "facts", tmp_path / "home")
    assert hi.shard_path("postings", 3).name.endswith(".v6.p3")
    with pytest.raises(ValueError, match="no such family: 'words'"):
        hi.shard_path("words", 3)
