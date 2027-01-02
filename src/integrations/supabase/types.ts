export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      app_user_connections: {
        Row: {
          account_email: string | null
          connection_key_ciphertext: string
          connector_id: string
          created_at: string
          id: string
          updated_at: string
          user_id: string
          verified_at: string | null
        }
        Insert: {
          account_email?: string | null
          connection_key_ciphertext: string
          connector_id: string
          created_at?: string
          id?: string
          updated_at?: string
          user_id: string
          verified_at?: string | null
        }
        Update: {
          account_email?: string | null
          connection_key_ciphertext?: string
          connector_id?: string
          created_at?: string
          id?: string
          updated_at?: string
          user_id?: string
          verified_at?: string | null
        }
        Relationships: []
      }
      ai_usage: {
        Row: {
          created_at: string
          id: string
          task: string
          tokens: number
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          task: string
          tokens?: number
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          task?: string
          tokens?: number
          user_id?: string
        }
        Relationships: []
      }
      automation_versions: {
        Row: {
          automation_id: string
          change_summary: string | null
          created_at: string
          created_by: string
          flow_json: Json
          id: string
          version_number: number
          workspace_id: string | null
        }
        Insert: {
          automation_id: string
          change_summary?: string | null
          created_at?: string
          created_by?: string
          flow_json: Json
          id?: string
          version_number: number
          workspace_id?: string | null
        }
        Update: {
          automation_id?: string
          change_summary?: string | null
          created_at?: string
          created_by?: string
          flow_json?: Json
          id?: string
          version_number?: number
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "automation_versions_automation_id_fkey"
            columns: ["automation_id"]
            isOneToOne: false
            referencedRelation: "automations"
            referencedColumns: ["id"]
          },
        ]
      },
      scheduled_run_locks: {
        Row: {
          automation_id: string
          lock_token: string
          locked_until: string
          updated_at: string
        }
        Insert: {
          automation_id: string
          lock_token: string
          locked_until: string
          updated_at?: string
        }
        Update: {
          automation_id?: string
          lock_token?: string
          locked_until?: string
          updated_at?: string
        }
        Relationships: []
      },
      automations: {
        Row: {
          created_at: string
          description: string | null
          flow_json: Json
          health_score: number
          id: string
          is_published: boolean
          last_run_at: string | null
          name: string
          published_at: string | null
          remix_count: number
          status: Database["public"]["Enums"]["automation_status"]
          updated_at: string
          user_id: string
          version: number
          vertical: string | null
          workspace_id: string | null
        }
        Insert: {
          created_at?: string
          description?: string | null
          flow_json?: Json
          health_score?: number
          id?: string
          is_published?: boolean
          last_run_at?: string | null
          name?: string
          published_at?: string | null
          remix_count?: number
          status?: Database["public"]["Enums"]["automation_status"]
          updated_at?: string
          user_id?: string
          version?: number
          vertical?: string | null
          workspace_id?: string | null
        }
        Update: {
          created_at?: string
          description?: string | null
          flow_json?: Json
          health_score?: number
          id?: string
          is_published?: boolean
          last_run_at?: string | null
          name?: string
          published_at?: string | null
          remix_count?: number
          status?: Database["public"]["Enums"]["automation_status"]
          updated_at?: string
          user_id?: string
          version?: number
          vertical?: string | null
          workspace_id?: string | null
        }
        Relationships: []
      }
      flow_connections: {
        Row: {
          automation_id: string
          condition_json: Json | null
          created_at: string
          id: string
          source_node_id: string
          target_node_id: string
          workspace_id: string | null
        }
        Insert: {
          automation_id: string
          condition_json?: Json | null
          created_at?: string
          id?: string
          source_node_id: string
          target_node_id: string
          workspace_id?: string | null
        }
        Update: {
          automation_id?: string
          condition_json?: Json | null
          created_at?: string
          id?: string
          source_node_id?: string
          target_node_id?: string
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "flow_connections_automation_id_fkey"
            columns: ["automation_id"]
            isOneToOne: false
            referencedRelation: "automations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "flow_connections_source_node_id_fkey"
            columns: ["source_node_id"]
            isOneToOne: false
            referencedRelation: "flow_nodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "flow_connections_target_node_id_fkey"
            columns: ["target_node_id"]
            isOneToOne: false
            referencedRelation: "flow_nodes"
            referencedColumns: ["id"]
          },
        ]
      }
      flow_nodes: {
        Row: {
          automation_id: string
          config_json: Json
          created_at: string
          def_id: string
          id: string
          label: string | null
          position_x: number
          position_y: number
          type: string
          updated_at: string
          workspace_id: string | null
        }
        Insert: {
          automation_id: string
          config_json?: Json
          created_at?: string
          def_id: string
          id?: string
          label?: string | null
          position_x?: number
          position_y?: number
          type: string
          updated_at?: string
          workspace_id?: string | null
        }
        Update: {
          automation_id?: string
          config_json?: Json
          created_at?: string
          def_id?: string
          id?: string
          label?: string | null
          position_x?: number
          position_y?: number
          type?: string
          updated_at?: string
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "flow_nodes_automation_id_fkey"
            columns: ["automation_id"]
            isOneToOne: false
            referencedRelation: "automations"
            referencedColumns: ["id"]
          },
        ]
      }
      integrations: {
        Row: {
          account_label: string | null
          auth_kind: string
          created_at: string
          display_name: string | null
          id: string
          last_verified_at: string | null
          provider: string
          scopes: string[]
          status: Database["public"]["Enums"]["integration_status"]
          updated_at: string
          user_id: string
          workspace_id: string | null
        }
        Insert: {
          account_label?: string | null
          auth_kind?: string
          created_at?: string
          display_name?: string | null
          id?: string
          last_verified_at?: string | null
          provider: string
          scopes?: string[]
          status?: Database["public"]["Enums"]["integration_status"]
          updated_at?: string
          user_id?: string
          workspace_id?: string | null
        }
        Update: {
          account_label?: string | null
          auth_kind?: string
          created_at?: string
          display_name?: string | null
          id?: string
          last_verified_at?: string | null
          provider?: string
          scopes?: string[]
          status?: Database["public"]["Enums"]["integration_status"]
          updated_at?: string
          user_id?: string
          workspace_id?: string | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          display_name: string | null
          id: string
          updated_at: string
          workspace_id: string | null
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          id: string
          updated_at?: string
          workspace_id?: string | null
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          updated_at?: string
          workspace_id?: string | null
        }
        Relationships: []
      }
      workflow_usage_events: {
        Row: {
          automation_id: string
          created_at: string
          duration_ms: number
          execution_job_id: string | null
          metered_units: number
          run_id: string
          run_status: "success" | "failed"
          steps_attempted: number
          steps_failed: number
          steps_succeeded: number
          trigger_type: "manual" | "scheduled" | "webhook"
          user_id: string
        }
        Insert: {
          automation_id: string
          created_at?: string
          duration_ms?: number
          execution_job_id?: string | null
          metered_units?: number
          run_id: string
          run_status: "success" | "failed"
          steps_attempted?: number
          steps_failed?: number
          steps_succeeded?: number
          trigger_type: "manual" | "scheduled" | "webhook"
          user_id: string
        }
        Update: {
          automation_id?: string
          created_at?: string
          duration_ms?: number
          execution_job_id?: string | null
          metered_units?: number
          run_id?: string
          run_status?: "success" | "failed"
          steps_attempted?: number
          steps_failed?: number
          steps_succeeded?: number
          trigger_type?: "manual" | "scheduled" | "webhook"
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workflow_usage_events_automation_id_fkey"
            columns: ["automation_id"]
            isOneToOne: false
            referencedRelation: "automations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflow_usage_events_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: true
            referencedRelation: "run_logs"
            referencedColumns: ["id"]
          },
        ]
      }
      run_logs: {
        Row: {
          automation_id: string
          execution_job_id: string | null
          queue_review_required: boolean
          created_at: string
          duration_ms: number | null
          error_summary: string | null
          finished_at: string | null
          id: string
          is_dry_run: boolean
          started_at: string
          status: Database["public"]["Enums"]["run_status"]
          trigger_type: string | null
          workspace_id: string | null
        }
        Insert: {
          automation_id: string
          execution_job_id?: string | null
          queue_review_required?: boolean
          created_at?: string
          duration_ms?: number | null
          error_summary?: string | null
          finished_at?: string | null
          id?: string
          is_dry_run?: boolean
          started_at?: string
          status?: Database["public"]["Enums"]["run_status"]
          trigger_type?: string | null
          workspace_id?: string | null
        }
        Update: {
          automation_id?: string
          execution_job_id?: string | null
          queue_review_required?: boolean
          created_at?: string
          duration_ms?: number | null
          error_summary?: string | null
          finished_at?: string | null
          id?: string
          is_dry_run?: boolean
          started_at?: string
          status?: Database["public"]["Enums"]["run_status"]
          trigger_type?: string | null
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "run_logs_automation_id_fkey"
            columns: ["automation_id"]
            isOneToOne: false
            referencedRelation: "automations"
            referencedColumns: ["id"]
          },
        ]
      }
      run_step_logs: {
        Row: {
          created_at: string
          outcome_state: string
          duration_ms: number | null
          error_detail: string | null
          id: string
          input_snapshot: Json | null
          node_id: string | null
          node_label: string | null
          output_snapshot: Json | null
          run_id: string
          status: Database["public"]["Enums"]["run_status"]
          step_index: number
          workspace_id: string | null
        }
        Insert: {
          created_at?: string
          outcome_state?: string
          duration_ms?: number | null
          error_detail?: string | null
          id?: string
          input_snapshot?: Json | null
          node_id?: string | null
          node_label?: string | null
          output_snapshot?: Json | null
          run_id: string
          status?: Database["public"]["Enums"]["run_status"]
          step_index?: number
          workspace_id?: string | null
        }
        Update: {
          created_at?: string
          outcome_state?: string
          duration_ms?: number | null
          error_detail?: string | null
          id?: string
          input_snapshot?: Json | null
          node_id?: string | null
          node_label?: string | null
          output_snapshot?: Json | null
          run_id?: string
          status?: Database["public"]["Enums"]["run_status"]
          step_index?: number
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "run_step_logs_node_id_fkey"
            columns: ["node_id"]
            isOneToOne: false
            referencedRelation: "flow_nodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "run_step_logs_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "run_logs"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      list_public_gallery: {
        Args: Record<PropertyKey, never>
        Returns: {
          id: string
          name: string
          description: string | null
          vertical: string | null
          published_at: string | null
          nodes: Json
          edges: Json
        }[]
      }
      owns_automation: { Args: { _automation_id: string }; Returns: boolean }
      owns_run: { Args: { _run_id: string }; Returns: boolean }
      consume_ai_plan_quota: { Args: { _task: string }; Returns: string | null }
      consume_gmail_test_quota: { Args: Record<PropertyKey, never>; Returns: boolean }
      claim_scheduled_automation: { Args: { _automation_id: string; _lease_seconds?: number }; Returns: string | null }
      release_scheduled_automation: { Args: { _automation_id: string; _lock_token: string; _last_run_at: string }; Returns: boolean }
      claim_manual_automation: { Args: { _automation_id: string; _lease_seconds?: number }; Returns: string | null }
      release_manual_automation: { Args: { _automation_id: string; _lock_token: string }; Returns: boolean }
      enqueue_execution_job: {
        Args: {
          _automation_id: string;
          _trigger_type: string;
          _idempotency_key: string;
          _payload?: Json;
          _requested_by?: string | null;
          _max_attempts?: number;
          _available_at?: string;
        };
        Returns: Json[];
      }
      claim_execution_job: { Args: { _lease_seconds?: number }; Returns: Json[] }
      heartbeat_execution_job: {
        Args: { _job_id: string; _worker_token: string; _lease_seconds?: number };
        Returns: boolean;
      }
      finish_execution_job: {
        Args: {
          _job_id: string;
          _worker_token: string;
          _status: string;
          _error?: string | null;
          _retry_at?: string | null;
        };
        Returns: boolean;
      }
      reserve_automation_credits: {
        Args: { p_user_id: string; p_idempotency_key: string; p_credits: number };
        Returns: string;
      };
      settle_automation_credits: {
        Args: { p_user_id: string; p_reservation_id: string; p_actual_credits: number; p_workflow_run_id?: string | null };
        Returns: boolean;
      };
      release_automation_credits: {
        Args: { p_user_id: string; p_reservation_id: string };
        Returns: boolean;
      };
      claim_automation_execution_entitlement: {
        Args: { p_user_id: string; p_automation_id: string; p_job_id: string };
        Returns: boolean;
      };
      heartbeat_automation_execution_entitlement: {
        Args: { p_user_id: string; p_job_id: string };
        Returns: boolean;
      };
      finish_automation_execution_entitlement: {
        Args: { p_user_id: string; p_job_id: string };
        Returns: boolean;
      };
      flag_stale_automation_credit_reservations: {
        Args: { p_stale_after?: string };
        Returns: number;
      };
      resolve_automation_credit_reconciliation: {
        Args: { p_user_id: string; p_reservation_id: string; p_actual_credits: number; p_confirmed_no_side_effects: boolean; p_resolution_key: string };
        Returns: boolean;
      };
      persist_execution_step_checkpoint: {
        Args: {
          _job_id: string;
          _worker_token: string;
          _run_id: string;
          _step_log_id: string;
          _step_index: number;
          _node_id: string;
          _workflow_digest: string;
          _prior_outputs: Json;
          _step_output_snapshot: Json;
          _duration_ms: number;
        };
        Returns: boolean;
      };
      claim_execution_step_action: {
        Args: {
          _job_id: string;
          _worker_token: string;
          _run_id: string;
          _step_index: number;
          _node_id: string;
          _workflow_digest: string;
          _action_digest: string;
          _idempotency_key: string;
          _provider_key: string;
        };
        Returns: { disposition: string; provider_receipt: Json }[];
      };
      authorize_execution_approval_resume: {
        Args: { _approval_request_id: string };
        Returns: boolean;
      };
      seed_execution_approval_continuation: {
        Args: {
          _approval_request_id: string;
          _job_id: string;
          _worker_token: string;
          _new_run_id: string;
        };
        Returns: { next_step_index: number; prior_outputs: Json }[];
      };
      finalize_execution_step_action: {
        Args: {
          _job_id: string;
          _worker_token: string;
          _run_id: string;
          _workflow_digest: string;
          _step_index: number;
          _action_digest: string;
          _state: string;
          _provider_receipt: Json;
        };
        Returns: boolean;
      };
    }
    Enums: {
      automation_status: "draft" | "live" | "paused"
      integration_status: "connected" | "needs_reauth" | "revoked" | "error"
      run_status:
        | "queued"
        | "running"
        | "success"
        | "failed"
        | "halted"
        | "dry_run"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      automation_status: ["draft", "live", "paused"],
      integration_status: ["connected", "needs_reauth", "revoked", "error"],
      run_status: [
        "queued",
        "running",
        "success",
        "failed",
        "halted",
        "dry_run",
      ],
    },
  },
} as const
