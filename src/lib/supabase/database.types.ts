export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      ai_conversations: {
        Row: {
          created_at: string;
          driver_id: string | null;
          id: string;
          title: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          driver_id?: string | null;
          id?: string;
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          created_at?: string;
          driver_id?: string | null;
          id?: string;
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_conversations_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ai_conversations_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "ai_conversations_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ai_conversations_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_messages: {
        Row: {
          content: NonNullable<Json>;
          conversation_id: string;
          created_at: string;
          id: number;
          input_tokens: number | null;
          model: string | null;
          output_tokens: number | null;
          role: string;
          stop_reason: string | null;
          tool_calls: Json | null;
        };
        ComputedFields: never;
        Insert: {
          content: NonNullable<Json>;
          conversation_id: string;
          created_at?: string;
          id?: never;
          input_tokens?: number | null;
          model?: string | null;
          output_tokens?: number | null;
          role: string;
          stop_reason?: string | null;
          tool_calls?: Json | null;
        };
        Update: {
          content?: NonNullable<Json>;
          conversation_id?: string;
          created_at?: string;
          id?: never;
          input_tokens?: number | null;
          model?: string | null;
          output_tokens?: number | null;
          role?: string;
          stop_reason?: string | null;
          tool_calls?: Json | null;
        };
        Relationships: [
          {
            foreignKeyName: "ai_messages_conversation_id_fkey";
            columns: ["conversation_id"];
            isOneToOne: false;
            referencedRelation: "ai_conversations";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_request_log: {
        Row: {
          created_at: string;
          id: number;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: never;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: never;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_request_log_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      audit_logs: {
        Row: {
          action: string;
          actor_id: string | null;
          actor_role: Database["public"]["Enums"]["app_role"] | null;
          changed_fields: string[] | null;
          context: NonNullable<Json>;
          id: number;
          new_data: Json | null;
          occurred_at: string;
          old_data: Json | null;
          record_id: string | null;
          table_name: string | null;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_id?: string | null;
          actor_role?: Database["public"]["Enums"]["app_role"] | null;
          changed_fields?: string[] | null;
          context?: NonNullable<Json>;
          id?: never;
          new_data?: Json | null;
          occurred_at?: string;
          old_data?: Json | null;
          record_id?: string | null;
          table_name?: string | null;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          actor_role?: Database["public"]["Enums"]["app_role"] | null;
          changed_fields?: string[] | null;
          context?: NonNullable<Json>;
          id?: never;
          new_data?: Json | null;
          occurred_at?: string;
          old_data?: Json | null;
          record_id?: string | null;
          table_name?: string | null;
        };
        Relationships: [];
      };
      auth_login_attempts: {
        Row: {
          attempted_at: string;
          email_hash: string;
          id: number;
          ip: string;
          succeeded: boolean;
        };
        ComputedFields: never;
        Insert: {
          attempted_at?: string;
          email_hash: string;
          id?: never;
          ip: string;
          succeeded: boolean;
        };
        Update: {
          attempted_at?: string;
          email_hash?: string;
          id?: never;
          ip?: string;
          succeeded?: boolean;
        };
        Relationships: [];
      };
      company_settings: {
        Row: {
          ai_enabled: boolean;
          cdl_expiry_alert_days: number;
          company_name: string;
          doc_expiry_alert_days: number;
          home_terminal_address: string | null;
          home_terminal_timezone: string;
          hos_adverse_driving_enabled: boolean;
          hos_big_day_16h_enabled: boolean;
          hos_cycle_rule: Database["public"]["Enums"]["hos_cycle_rule"];
          hos_day_start_time: string;
          hos_restart_34_enabled: boolean;
          hos_short_haul_enabled: boolean;
          hos_split_sleeper_enabled: boolean;
          hos_warn_break_min: number;
          hos_warn_cycle_min: number;
          hos_warn_drive_min: number;
          hos_warn_shift_min: number;
          id: number;
          mc_number: string | null;
          planning_avg_speed_mph: number;
          require_independent_correction_review: boolean;
          updated_at: string;
          updated_by: string | null;
          usdot_number: string | null;
        };
        ComputedFields: never;
        Insert: {
          ai_enabled?: boolean;
          cdl_expiry_alert_days?: number;
          company_name: string;
          doc_expiry_alert_days?: number;
          home_terminal_address?: string | null;
          home_terminal_timezone?: string;
          hos_adverse_driving_enabled?: boolean;
          hos_big_day_16h_enabled?: boolean;
          hos_cycle_rule?: Database["public"]["Enums"]["hos_cycle_rule"];
          hos_day_start_time?: string;
          hos_restart_34_enabled?: boolean;
          hos_short_haul_enabled?: boolean;
          hos_split_sleeper_enabled?: boolean;
          hos_warn_break_min?: number;
          hos_warn_cycle_min?: number;
          hos_warn_drive_min?: number;
          hos_warn_shift_min?: number;
          id?: number;
          mc_number?: string | null;
          planning_avg_speed_mph?: number;
          require_independent_correction_review?: boolean;
          updated_at?: string;
          updated_by?: string | null;
          usdot_number?: string | null;
        };
        Update: {
          ai_enabled?: boolean;
          cdl_expiry_alert_days?: number;
          company_name?: string;
          doc_expiry_alert_days?: number;
          home_terminal_address?: string | null;
          home_terminal_timezone?: string;
          hos_adverse_driving_enabled?: boolean;
          hos_big_day_16h_enabled?: boolean;
          hos_cycle_rule?: Database["public"]["Enums"]["hos_cycle_rule"];
          hos_day_start_time?: string;
          hos_restart_34_enabled?: boolean;
          hos_short_haul_enabled?: boolean;
          hos_split_sleeper_enabled?: boolean;
          hos_warn_break_min?: number;
          hos_warn_cycle_min?: number;
          hos_warn_drive_min?: number;
          hos_warn_shift_min?: number;
          id?: number;
          mc_number?: string | null;
          planning_avg_speed_mph?: number;
          require_independent_correction_review?: boolean;
          updated_at?: string;
          updated_by?: string | null;
          usdot_number?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "company_settings_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      document_analyses: {
        Row: {
          created_at: string;
          document_id: string;
          document_type: Database["public"]["Enums"]["document_type"];
          error_code: string | null;
          error_message: string | null;
          extracted: Json | null;
          file_sha256: string | null;
          id: string;
          input_tokens: number | null;
          model: string;
          output_tokens: number | null;
          requested_by: string;
          status: Database["public"]["Enums"]["document_analysis_status"];
          stop_reason: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          document_id: string;
          document_type: Database["public"]["Enums"]["document_type"];
          error_code?: string | null;
          error_message?: string | null;
          extracted?: Json | null;
          file_sha256?: string | null;
          id?: string;
          input_tokens?: number | null;
          model: string;
          output_tokens?: number | null;
          requested_by?: string;
          status: Database["public"]["Enums"]["document_analysis_status"];
          stop_reason?: string | null;
        };
        Update: {
          created_at?: string;
          document_id?: string;
          document_type?: Database["public"]["Enums"]["document_type"];
          error_code?: string | null;
          error_message?: string | null;
          extracted?: Json | null;
          file_sha256?: string | null;
          id?: string;
          input_tokens?: number | null;
          model?: string;
          output_tokens?: number | null;
          requested_by?: string;
          status?: Database["public"]["Enums"]["document_analysis_status"];
          stop_reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "document_analyses_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "documents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "document_analyses_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "v_documents_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "document_analyses_requested_by_fkey";
            columns: ["requested_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      document_upload_intents: {
        Row: {
          created_at: string;
          created_by: string;
          document_type: Database["public"]["Enums"]["document_type"];
          driver_id: string | null;
          expires_at: string;
          expires_on: string | null;
          file_name: string;
          id: string;
          issued_on: string | null;
          load_id: string | null;
          mime_type: string;
          notes: string | null;
          size_bytes: number;
          storage_path: string;
          title: string;
          trailer_id: string | null;
          truck_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string;
          document_type: Database["public"]["Enums"]["document_type"];
          driver_id?: string | null;
          expires_at?: string;
          expires_on?: string | null;
          file_name: string;
          id?: string;
          issued_on?: string | null;
          load_id?: string | null;
          mime_type: string;
          notes?: string | null;
          size_bytes: number;
          storage_path: string;
          title: string;
          trailer_id?: string | null;
          truck_id?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          document_type?: Database["public"]["Enums"]["document_type"];
          driver_id?: string | null;
          expires_at?: string;
          expires_on?: string | null;
          file_name?: string;
          id?: string;
          issued_on?: string | null;
          load_id?: string | null;
          mime_type?: string;
          notes?: string | null;
          size_bytes?: number;
          storage_path?: string;
          title?: string;
          trailer_id?: string | null;
          truck_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "document_upload_intents_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "document_upload_intents_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "document_upload_intents_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "document_upload_intents_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "document_upload_intents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "loads";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "document_upload_intents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["active_load_id"];
          },
          {
            foreignKeyName: "document_upload_intents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["active_load_id"];
          },
          {
            foreignKeyName: "document_upload_intents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_loads_current";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "document_upload_intents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_loads_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "document_upload_intents_trailer_id_fkey";
            columns: ["trailer_id"];
            isOneToOne: false;
            referencedRelation: "trailers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "document_upload_intents_truck_id_fkey";
            columns: ["truck_id"];
            isOneToOne: false;
            referencedRelation: "trucks";
            referencedColumns: ["id"];
          },
        ];
      };
      documents: {
        Row: {
          archived_at: string | null;
          document_type: Database["public"]["Enums"]["document_type"];
          driver_id: string | null;
          expires_on: string | null;
          file_name: string;
          id: string;
          issued_on: string | null;
          load_id: string | null;
          mime_type: string;
          notes: string | null;
          review_note: string | null;
          review_status: Database["public"]["Enums"]["document_review_status"];
          reviewed_at: string | null;
          reviewed_by: string | null;
          sha256: string | null;
          size_bytes: number;
          storage_bucket: string;
          storage_path: string;
          title: string;
          trailer_id: string | null;
          truck_id: string | null;
          uploaded_at: string;
          uploaded_by: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          document_type: Database["public"]["Enums"]["document_type"];
          driver_id?: string | null;
          expires_on?: string | null;
          file_name: string;
          id?: string;
          issued_on?: string | null;
          load_id?: string | null;
          mime_type: string;
          notes?: string | null;
          review_note?: string | null;
          review_status?: Database["public"]["Enums"]["document_review_status"];
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          sha256?: string | null;
          size_bytes: number;
          storage_bucket?: string;
          storage_path: string;
          title: string;
          trailer_id?: string | null;
          truck_id?: string | null;
          uploaded_at?: string;
          uploaded_by?: string;
        };
        Update: {
          archived_at?: string | null;
          document_type?: Database["public"]["Enums"]["document_type"];
          driver_id?: string | null;
          expires_on?: string | null;
          file_name?: string;
          id?: string;
          issued_on?: string | null;
          load_id?: string | null;
          mime_type?: string;
          notes?: string | null;
          review_note?: string | null;
          review_status?: Database["public"]["Enums"]["document_review_status"];
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          sha256?: string | null;
          size_bytes?: number;
          storage_bucket?: string;
          storage_path?: string;
          title?: string;
          trailer_id?: string | null;
          truck_id?: string | null;
          uploaded_at?: string;
          uploaded_by?: string;
        };
        Relationships: [
          {
            foreignKeyName: "documents_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "documents_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "loads";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["active_load_id"];
          },
          {
            foreignKeyName: "documents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["active_load_id"];
          },
          {
            foreignKeyName: "documents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_loads_current";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_loads_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_trailer_id_fkey";
            columns: ["trailer_id"];
            isOneToOne: false;
            referencedRelation: "trailers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_truck_id_fkey";
            columns: ["truck_id"];
            isOneToOne: false;
            referencedRelation: "trucks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_uploaded_by_fkey";
            columns: ["uploaded_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      driver_assignments: {
        Row: {
          co_driver_id: string | null;
          created_at: string;
          created_by: string | null;
          driver_id: string;
          effective_from: string;
          effective_to: string | null;
          id: string;
          notes: string | null;
          trailer_id: string | null;
          truck_id: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          co_driver_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          driver_id: string;
          effective_from?: string;
          effective_to?: string | null;
          id?: string;
          notes?: string | null;
          trailer_id?: string | null;
          truck_id?: string | null;
          updated_at?: string;
        };
        Update: {
          co_driver_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          driver_id?: string;
          effective_from?: string;
          effective_to?: string | null;
          id?: string;
          notes?: string | null;
          trailer_id?: string | null;
          truck_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "driver_assignments_co_driver_id_fkey";
            columns: ["co_driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "driver_assignments_co_driver_id_fkey";
            columns: ["co_driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "driver_assignments_co_driver_id_fkey";
            columns: ["co_driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "driver_assignments_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "driver_assignments_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "driver_assignments_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "driver_assignments_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "driver_assignments_trailer_id_fkey";
            columns: ["trailer_id"];
            isOneToOne: false;
            referencedRelation: "trailers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "driver_assignments_truck_id_fkey";
            columns: ["truck_id"];
            isOneToOne: false;
            referencedRelation: "trucks";
            referencedColumns: ["id"];
          },
        ];
      };
      drivers: {
        Row: {
          cdl_class: Database["public"]["Enums"]["cdl_class"] | null;
          cdl_expires_on: string;
          cdl_number: string;
          cdl_state: string;
          created_at: string;
          created_by: string | null;
          dispatcher_id: string | null;
          driver_code: string;
          email: string | null;
          employment_status: Database["public"]["Enums"]["employment_status"];
          full_name: string;
          hire_date: string | null;
          home_state: string | null;
          id: string;
          medical_card_expires_on: string | null;
          notes: string | null;
          phone: string | null;
          termination_date: string | null;
          timezone: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          cdl_class?: Database["public"]["Enums"]["cdl_class"] | null;
          cdl_expires_on: string;
          cdl_number: string;
          cdl_state: string;
          created_at?: string;
          created_by?: string | null;
          dispatcher_id?: string | null;
          driver_code: string;
          email?: string | null;
          employment_status?: Database["public"]["Enums"]["employment_status"];
          full_name: string;
          hire_date?: string | null;
          home_state?: string | null;
          id?: string;
          medical_card_expires_on?: string | null;
          notes?: string | null;
          phone?: string | null;
          termination_date?: string | null;
          timezone?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          cdl_class?: Database["public"]["Enums"]["cdl_class"] | null;
          cdl_expires_on?: string;
          cdl_number?: string;
          cdl_state?: string;
          created_at?: string;
          created_by?: string | null;
          dispatcher_id?: string | null;
          driver_code?: string;
          email?: string | null;
          employment_status?: Database["public"]["Enums"]["employment_status"];
          full_name?: string;
          hire_date?: string | null;
          home_state?: string | null;
          id?: string;
          medical_card_expires_on?: string | null;
          notes?: string | null;
          phone?: string | null;
          termination_date?: string | null;
          timezone?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "drivers_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "drivers_dispatcher_id_fkey";
            columns: ["dispatcher_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "drivers_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      duty_event_corrections: {
        Row: {
          applied_event_id: string | null;
          cancelled_at: string | null;
          driver_id: string;
          id: string;
          kind: Database["public"]["Enums"]["correction_kind"];
          original_snapshot: Json | null;
          proposed_adverse_driving: boolean | null;
          proposed_location_text: string | null;
          proposed_notes: string | null;
          proposed_special_category: Database["public"]["Enums"]["special_driving_category"] | null;
          proposed_started_at: string | null;
          proposed_status: Database["public"]["Enums"]["duty_status"] | null;
          reason: string;
          requested_at: string;
          requested_by: string;
          review_note: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          status: Database["public"]["Enums"]["approval_status"];
          target_event_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          applied_event_id?: string | null;
          cancelled_at?: string | null;
          driver_id: string;
          id?: string;
          kind: Database["public"]["Enums"]["correction_kind"];
          original_snapshot?: Json | null;
          proposed_adverse_driving?: boolean | null;
          proposed_location_text?: string | null;
          proposed_notes?: string | null;
          proposed_special_category?:
            | Database["public"]["Enums"]["special_driving_category"]
            | null;
          proposed_started_at?: string | null;
          proposed_status?: Database["public"]["Enums"]["duty_status"] | null;
          reason: string;
          requested_at?: string;
          requested_by?: string;
          review_note?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: Database["public"]["Enums"]["approval_status"];
          target_event_id?: string | null;
        };
        Update: {
          applied_event_id?: string | null;
          cancelled_at?: string | null;
          driver_id?: string;
          id?: string;
          kind?: Database["public"]["Enums"]["correction_kind"];
          original_snapshot?: Json | null;
          proposed_adverse_driving?: boolean | null;
          proposed_location_text?: string | null;
          proposed_notes?: string | null;
          proposed_special_category?:
            | Database["public"]["Enums"]["special_driving_category"]
            | null;
          proposed_started_at?: string | null;
          proposed_status?: Database["public"]["Enums"]["duty_status"] | null;
          reason?: string;
          requested_at?: string;
          requested_by?: string;
          review_note?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: Database["public"]["Enums"]["approval_status"];
          target_event_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "duty_event_corrections_applied_event_id_fkey";
            columns: ["applied_event_id"];
            isOneToOne: false;
            referencedRelation: "duty_status_events";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_event_corrections_applied_event_id_fkey";
            columns: ["applied_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_effective";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_event_corrections_applied_event_id_fkey";
            columns: ["applied_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_history";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_event_corrections_applied_event_id_fkey";
            columns: ["applied_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_history";
            referencedColumns: ["superseded_by"];
          },
          {
            foreignKeyName: "duty_event_corrections_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_event_corrections_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "duty_event_corrections_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_event_corrections_requested_by_fkey";
            columns: ["requested_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_event_corrections_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_event_corrections_target_event_id_fkey";
            columns: ["target_event_id"];
            isOneToOne: false;
            referencedRelation: "duty_status_events";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_event_corrections_target_event_id_fkey";
            columns: ["target_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_effective";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_event_corrections_target_event_id_fkey";
            columns: ["target_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_history";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_event_corrections_target_event_id_fkey";
            columns: ["target_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_history";
            referencedColumns: ["superseded_by"];
          },
        ];
      };
      duty_status_events: {
        Row: {
          adverse_driving: boolean;
          correction_id: string | null;
          created_at: string;
          created_by: string | null;
          driver_id: string;
          engine_hours: number | null;
          id: string;
          kind: Database["public"]["Enums"]["duty_event_kind"];
          latitude: number | null;
          location_text: string | null;
          longitude: number | null;
          notes: string | null;
          odometer_miles: number | null;
          origin: Database["public"]["Enums"]["duty_event_origin"];
          source_ref: string | null;
          special_category: Database["public"]["Enums"]["special_driving_category"];
          started_at: string;
          status: Database["public"]["Enums"]["duty_status"] | null;
          supersedes_event_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          adverse_driving?: boolean;
          correction_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          driver_id: string;
          engine_hours?: number | null;
          id?: string;
          kind?: Database["public"]["Enums"]["duty_event_kind"];
          latitude?: number | null;
          location_text?: string | null;
          longitude?: number | null;
          notes?: string | null;
          odometer_miles?: number | null;
          origin: Database["public"]["Enums"]["duty_event_origin"];
          source_ref?: string | null;
          special_category?: Database["public"]["Enums"]["special_driving_category"];
          started_at: string;
          status?: Database["public"]["Enums"]["duty_status"] | null;
          supersedes_event_id?: string | null;
        };
        Update: {
          adverse_driving?: boolean;
          correction_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          driver_id?: string;
          engine_hours?: number | null;
          id?: string;
          kind?: Database["public"]["Enums"]["duty_event_kind"];
          latitude?: number | null;
          location_text?: string | null;
          longitude?: number | null;
          notes?: string | null;
          odometer_miles?: number | null;
          origin?: Database["public"]["Enums"]["duty_event_origin"];
          source_ref?: string | null;
          special_category?: Database["public"]["Enums"]["special_driving_category"];
          started_at?: string;
          status?: Database["public"]["Enums"]["duty_status"] | null;
          supersedes_event_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "duty_status_events_correction_id_fkey";
            columns: ["correction_id"];
            isOneToOne: false;
            referencedRelation: "duty_event_corrections";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "duty_status_events_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_supersedes_event_id_fkey";
            columns: ["supersedes_event_id"];
            isOneToOne: false;
            referencedRelation: "duty_status_events";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_supersedes_event_id_fkey";
            columns: ["supersedes_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_effective";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_supersedes_event_id_fkey";
            columns: ["supersedes_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_history";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_supersedes_event_id_fkey";
            columns: ["supersedes_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_history";
            referencedColumns: ["superseded_by"];
          },
        ];
      };
      hos_calculations: {
        Row: {
          alert_level: Database["public"]["Enums"]["hos_alert_level"];
          as_of: string;
          break_remaining_min: number;
          can_drive: boolean;
          computed_at: string;
          current_status: Database["public"]["Enums"]["duty_status"] | null;
          current_status_since: string | null;
          cycle_remaining_min: number;
          cycle_used_min: number;
          drive_remaining_min: number;
          driver_id: string;
          id: string;
          input_hash: string;
          limiting_factor: string | null;
          next_reset_at: string | null;
          restart_34_at: string | null;
          result: NonNullable<Json>;
          ruleset_version: string;
          shift_ends_at: string | null;
          shift_remaining_min: number;
          shift_started_at: string | null;
          violation_count: number;
        };
        ComputedFields: never;
        Insert: {
          alert_level: Database["public"]["Enums"]["hos_alert_level"];
          as_of: string;
          break_remaining_min: number;
          can_drive: boolean;
          computed_at?: string;
          current_status?: Database["public"]["Enums"]["duty_status"] | null;
          current_status_since?: string | null;
          cycle_remaining_min: number;
          cycle_used_min: number;
          drive_remaining_min: number;
          driver_id: string;
          id?: string;
          input_hash: string;
          limiting_factor?: string | null;
          next_reset_at?: string | null;
          restart_34_at?: string | null;
          result: NonNullable<Json>;
          ruleset_version: string;
          shift_ends_at?: string | null;
          shift_remaining_min: number;
          shift_started_at?: string | null;
          violation_count?: number;
        };
        Update: {
          alert_level?: Database["public"]["Enums"]["hos_alert_level"];
          as_of?: string;
          break_remaining_min?: number;
          can_drive?: boolean;
          computed_at?: string;
          current_status?: Database["public"]["Enums"]["duty_status"] | null;
          current_status_since?: string | null;
          cycle_remaining_min?: number;
          cycle_used_min?: number;
          drive_remaining_min?: number;
          driver_id?: string;
          id?: string;
          input_hash?: string;
          limiting_factor?: string | null;
          next_reset_at?: string | null;
          restart_34_at?: string | null;
          result?: NonNullable<Json>;
          ruleset_version?: string;
          shift_ends_at?: string | null;
          shift_remaining_min?: number;
          shift_started_at?: string | null;
          violation_count?: number;
        };
        Relationships: [
          {
            foreignKeyName: "hos_calculations_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "hos_calculations_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "hos_calculations_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
        ];
      };
      load_assignments: {
        Row: {
          assigned_at: string;
          assigned_by: string | null;
          co_driver_id: string | null;
          driver_id: string;
          id: string;
          load_id: string;
          note: string | null;
          trailer_id: string | null;
          truck_id: string | null;
          unassigned_at: string | null;
          unassigned_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          assigned_at?: string;
          assigned_by?: string | null;
          co_driver_id?: string | null;
          driver_id: string;
          id?: string;
          load_id: string;
          note?: string | null;
          trailer_id?: string | null;
          truck_id?: string | null;
          unassigned_at?: string | null;
          unassigned_by?: string | null;
        };
        Update: {
          assigned_at?: string;
          assigned_by?: string | null;
          co_driver_id?: string | null;
          driver_id?: string;
          id?: string;
          load_id?: string;
          note?: string | null;
          trailer_id?: string | null;
          truck_id?: string | null;
          unassigned_at?: string | null;
          unassigned_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "load_assignments_assigned_by_fkey";
            columns: ["assigned_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_co_driver_id_fkey";
            columns: ["co_driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_co_driver_id_fkey";
            columns: ["co_driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "load_assignments_co_driver_id_fkey";
            columns: ["co_driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "load_assignments_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "loads";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["active_load_id"];
          },
          {
            foreignKeyName: "load_assignments_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["active_load_id"];
          },
          {
            foreignKeyName: "load_assignments_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_loads_current";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_loads_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_trailer_id_fkey";
            columns: ["trailer_id"];
            isOneToOne: false;
            referencedRelation: "trailers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_truck_id_fkey";
            columns: ["truck_id"];
            isOneToOne: false;
            referencedRelation: "trucks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_unassigned_by_fkey";
            columns: ["unassigned_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      load_notes: {
        Row: {
          author_id: string;
          body: string;
          created_at: string;
          id: number;
          load_id: string;
        };
        ComputedFields: never;
        Insert: {
          author_id?: string;
          body: string;
          created_at?: string;
          id?: never;
          load_id: string;
        };
        Update: {
          author_id?: string;
          body?: string;
          created_at?: string;
          id?: never;
          load_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "load_notes_author_id_fkey";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_notes_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "loads";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_notes_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["active_load_id"];
          },
          {
            foreignKeyName: "load_notes_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["active_load_id"];
          },
          {
            foreignKeyName: "load_notes_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_loads_current";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_notes_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_loads_list";
            referencedColumns: ["id"];
          },
        ];
      };
      load_status_history: {
        Row: {
          changed_at: string;
          changed_by: string | null;
          from_status: Database["public"]["Enums"]["load_status"] | null;
          id: number;
          load_id: string;
          note: string | null;
          to_status: Database["public"]["Enums"]["load_status"];
        };
        ComputedFields: never;
        Insert: {
          changed_at?: string;
          changed_by?: string | null;
          from_status?: Database["public"]["Enums"]["load_status"] | null;
          id?: never;
          load_id: string;
          note?: string | null;
          to_status: Database["public"]["Enums"]["load_status"];
        };
        Update: {
          changed_at?: string;
          changed_by?: string | null;
          from_status?: Database["public"]["Enums"]["load_status"] | null;
          id?: never;
          load_id?: string;
          note?: string | null;
          to_status?: Database["public"]["Enums"]["load_status"];
        };
        Relationships: [
          {
            foreignKeyName: "load_status_history_changed_by_fkey";
            columns: ["changed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_status_history_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "loads";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_status_history_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["active_load_id"];
          },
          {
            foreignKeyName: "load_status_history_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["active_load_id"];
          },
          {
            foreignKeyName: "load_status_history_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_loads_current";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_status_history_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_loads_list";
            referencedColumns: ["id"];
          },
        ];
      };
      loads: {
        Row: {
          actual_delivery_at: string | null;
          actual_pickup_at: string | null;
          broker_mc: string | null;
          broker_name: string;
          broker_reference: string | null;
          cancelled_reason: string | null;
          commodity: string | null;
          created_at: string;
          created_by: string | null;
          deadhead_miles: number | null;
          delivery_address: string;
          delivery_at: string;
          delivery_city: string;
          delivery_facility: string | null;
          delivery_postal_code: string | null;
          delivery_state: string;
          delivery_timezone: string;
          equipment_type: Database["public"]["Enums"]["trailer_type"] | null;
          id: string;
          load_number: string;
          miles: number | null;
          pickup_address: string;
          pickup_at: string;
          pickup_city: string;
          pickup_facility: string | null;
          pickup_postal_code: string | null;
          pickup_state: string;
          pickup_timezone: string;
          rate_cents: number;
          special_instructions: string | null;
          status: Database["public"]["Enums"]["load_status"];
          updated_at: string;
          updated_by: string | null;
          weight_lbs: number | null;
        };
        ComputedFields: never;
        Insert: {
          actual_delivery_at?: string | null;
          actual_pickup_at?: string | null;
          broker_mc?: string | null;
          broker_name: string;
          broker_reference?: string | null;
          cancelled_reason?: string | null;
          commodity?: string | null;
          created_at?: string;
          created_by?: string | null;
          deadhead_miles?: number | null;
          delivery_address: string;
          delivery_at: string;
          delivery_city: string;
          delivery_facility?: string | null;
          delivery_postal_code?: string | null;
          delivery_state: string;
          delivery_timezone?: string;
          equipment_type?: Database["public"]["Enums"]["trailer_type"] | null;
          id?: string;
          load_number?: string;
          miles?: number | null;
          pickup_address: string;
          pickup_at: string;
          pickup_city: string;
          pickup_facility?: string | null;
          pickup_postal_code?: string | null;
          pickup_state: string;
          pickup_timezone?: string;
          rate_cents: number;
          special_instructions?: string | null;
          status?: Database["public"]["Enums"]["load_status"];
          updated_at?: string;
          updated_by?: string | null;
          weight_lbs?: number | null;
        };
        Update: {
          actual_delivery_at?: string | null;
          actual_pickup_at?: string | null;
          broker_mc?: string | null;
          broker_name?: string;
          broker_reference?: string | null;
          cancelled_reason?: string | null;
          commodity?: string | null;
          created_at?: string;
          created_by?: string | null;
          deadhead_miles?: number | null;
          delivery_address?: string;
          delivery_at?: string;
          delivery_city?: string;
          delivery_facility?: string | null;
          delivery_postal_code?: string | null;
          delivery_state?: string;
          delivery_timezone?: string;
          equipment_type?: Database["public"]["Enums"]["trailer_type"] | null;
          id?: string;
          load_number?: string;
          miles?: number | null;
          pickup_address?: string;
          pickup_at?: string;
          pickup_city?: string;
          pickup_facility?: string | null;
          pickup_postal_code?: string | null;
          pickup_state?: string;
          pickup_timezone?: string;
          rate_cents?: number;
          special_instructions?: string | null;
          status?: Database["public"]["Enums"]["load_status"];
          updated_at?: string;
          updated_by?: string | null;
          weight_lbs?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "loads_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "loads_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      notifications: {
        Row: {
          body: string | null;
          created_at: string;
          dedupe_key: string | null;
          entity_id: string | null;
          entity_table: string | null;
          id: string;
          link_path: string | null;
          read_at: string | null;
          recipient_id: string;
          severity: Database["public"]["Enums"]["notification_severity"];
          title: string;
          type: Database["public"]["Enums"]["notification_type"];
        };
        ComputedFields: never;
        Insert: {
          body?: string | null;
          created_at?: string;
          dedupe_key?: string | null;
          entity_id?: string | null;
          entity_table?: string | null;
          id?: string;
          link_path?: string | null;
          read_at?: string | null;
          recipient_id: string;
          severity?: Database["public"]["Enums"]["notification_severity"];
          title: string;
          type: Database["public"]["Enums"]["notification_type"];
        };
        Update: {
          body?: string | null;
          created_at?: string;
          dedupe_key?: string | null;
          entity_id?: string | null;
          entity_table?: string | null;
          id?: string;
          link_path?: string | null;
          read_at?: string | null;
          recipient_id?: string;
          severity?: Database["public"]["Enums"]["notification_severity"];
          title?: string;
          type?: Database["public"]["Enums"]["notification_type"];
        };
        Relationships: [
          {
            foreignKeyName: "notifications_recipient_id_fkey";
            columns: ["recipient_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          created_at: string;
          created_by: string | null;
          deactivated_at: string | null;
          email: string;
          full_name: string;
          id: string;
          is_active: boolean;
          last_sign_in_at: string | null;
          locale: string;
          phone: string | null;
          role: Database["public"]["Enums"]["app_role"];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          deactivated_at?: string | null;
          email: string;
          full_name: string;
          id: string;
          is_active?: boolean;
          last_sign_in_at?: string | null;
          locale?: string;
          phone?: string | null;
          role: Database["public"]["Enums"]["app_role"];
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          deactivated_at?: string | null;
          email?: string;
          full_name?: string;
          id?: string;
          is_active?: boolean;
          last_sign_in_at?: string | null;
          locale?: string;
          phone?: string | null;
          role?: Database["public"]["Enums"]["app_role"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profiles_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      safety_review_notes: {
        Row: {
          author_id: string;
          body: string;
          created_at: string;
          id: number;
          review_id: string;
        };
        ComputedFields: never;
        Insert: {
          author_id?: string;
          body: string;
          created_at?: string;
          id?: never;
          review_id: string;
        };
        Update: {
          author_id?: string;
          body?: string;
          created_at?: string;
          id?: never;
          review_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "safety_review_notes_author_id_fkey";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "safety_review_notes_review_id_fkey";
            columns: ["review_id"];
            isOneToOne: false;
            referencedRelation: "safety_reviews";
            referencedColumns: ["id"];
          },
        ];
      };
      safety_reviews: {
        Row: {
          assigned_to: string | null;
          closed_at: string | null;
          closed_by: string | null;
          correction_id: string | null;
          created_at: string;
          document_id: string | null;
          driver_id: string | null;
          id: string;
          load_id: string | null;
          opened_at: string;
          opened_by: string;
          outcome: Database["public"]["Enums"]["safety_review_outcome"] | null;
          period_end: string | null;
          period_start: string | null;
          review_type: Database["public"]["Enums"]["safety_review_type"];
          status: Database["public"]["Enums"]["safety_review_status"];
          summary: string | null;
          title: string;
          updated_at: string;
          violation_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          assigned_to?: string | null;
          closed_at?: string | null;
          closed_by?: string | null;
          correction_id?: string | null;
          created_at?: string;
          document_id?: string | null;
          driver_id?: string | null;
          id?: string;
          load_id?: string | null;
          opened_at?: string;
          opened_by?: string;
          outcome?: Database["public"]["Enums"]["safety_review_outcome"] | null;
          period_end?: string | null;
          period_start?: string | null;
          review_type: Database["public"]["Enums"]["safety_review_type"];
          status?: Database["public"]["Enums"]["safety_review_status"];
          summary?: string | null;
          title: string;
          updated_at?: string;
          violation_id?: string | null;
        };
        Update: {
          assigned_to?: string | null;
          closed_at?: string | null;
          closed_by?: string | null;
          correction_id?: string | null;
          created_at?: string;
          document_id?: string | null;
          driver_id?: string | null;
          id?: string;
          load_id?: string | null;
          opened_at?: string;
          opened_by?: string;
          outcome?: Database["public"]["Enums"]["safety_review_outcome"] | null;
          period_end?: string | null;
          period_start?: string | null;
          review_type?: Database["public"]["Enums"]["safety_review_type"];
          status?: Database["public"]["Enums"]["safety_review_status"];
          summary?: string | null;
          title?: string;
          updated_at?: string;
          violation_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "safety_reviews_assigned_to_fkey";
            columns: ["assigned_to"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "safety_reviews_closed_by_fkey";
            columns: ["closed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "safety_reviews_correction_id_fkey";
            columns: ["correction_id"];
            isOneToOne: false;
            referencedRelation: "duty_event_corrections";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "safety_reviews_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "documents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "safety_reviews_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "v_documents_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "safety_reviews_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "safety_reviews_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "safety_reviews_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "safety_reviews_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "loads";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "safety_reviews_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["active_load_id"];
          },
          {
            foreignKeyName: "safety_reviews_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["active_load_id"];
          },
          {
            foreignKeyName: "safety_reviews_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_loads_current";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "safety_reviews_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_loads_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "safety_reviews_opened_by_fkey";
            columns: ["opened_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "safety_reviews_violation_id_fkey";
            columns: ["violation_id"];
            isOneToOne: false;
            referencedRelation: "violations";
            referencedColumns: ["id"];
          },
        ];
      };
      trailers: {
        Row: {
          annual_inspection_due_on: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          length_ft: number | null;
          license_plate: string | null;
          make: string | null;
          model: string | null;
          model_year: number | null;
          notes: string | null;
          plate_state: string | null;
          registration_expires_on: string | null;
          status: Database["public"]["Enums"]["equipment_status"];
          status_changed_at: string | null;
          status_reason: string | null;
          trailer_type: Database["public"]["Enums"]["trailer_type"];
          unit_number: string;
          updated_at: string;
          updated_by: string | null;
          vin: string | null;
        };
        ComputedFields: never;
        Insert: {
          annual_inspection_due_on?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          length_ft?: number | null;
          license_plate?: string | null;
          make?: string | null;
          model?: string | null;
          model_year?: number | null;
          notes?: string | null;
          plate_state?: string | null;
          registration_expires_on?: string | null;
          status?: Database["public"]["Enums"]["equipment_status"];
          status_changed_at?: string | null;
          status_reason?: string | null;
          trailer_type?: Database["public"]["Enums"]["trailer_type"];
          unit_number: string;
          updated_at?: string;
          updated_by?: string | null;
          vin?: string | null;
        };
        Update: {
          annual_inspection_due_on?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          length_ft?: number | null;
          license_plate?: string | null;
          make?: string | null;
          model?: string | null;
          model_year?: number | null;
          notes?: string | null;
          plate_state?: string | null;
          registration_expires_on?: string | null;
          status?: Database["public"]["Enums"]["equipment_status"];
          status_changed_at?: string | null;
          status_reason?: string | null;
          trailer_type?: Database["public"]["Enums"]["trailer_type"];
          unit_number?: string;
          updated_at?: string;
          updated_by?: string | null;
          vin?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "trailers_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "trailers_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      trucks: {
        Row: {
          annual_inspection_due_on: string | null;
          created_at: string;
          created_by: string | null;
          eld_device_serial: string | null;
          id: string;
          license_plate: string | null;
          make: string | null;
          model: string | null;
          model_year: number | null;
          notes: string | null;
          odometer_miles: number | null;
          plate_state: string | null;
          registration_expires_on: string | null;
          status: Database["public"]["Enums"]["equipment_status"];
          status_changed_at: string | null;
          status_reason: string | null;
          unit_number: string;
          updated_at: string;
          updated_by: string | null;
          vin: string | null;
        };
        ComputedFields: never;
        Insert: {
          annual_inspection_due_on?: string | null;
          created_at?: string;
          created_by?: string | null;
          eld_device_serial?: string | null;
          id?: string;
          license_plate?: string | null;
          make?: string | null;
          model?: string | null;
          model_year?: number | null;
          notes?: string | null;
          odometer_miles?: number | null;
          plate_state?: string | null;
          registration_expires_on?: string | null;
          status?: Database["public"]["Enums"]["equipment_status"];
          status_changed_at?: string | null;
          status_reason?: string | null;
          unit_number: string;
          updated_at?: string;
          updated_by?: string | null;
          vin?: string | null;
        };
        Update: {
          annual_inspection_due_on?: string | null;
          created_at?: string;
          created_by?: string | null;
          eld_device_serial?: string | null;
          id?: string;
          license_plate?: string | null;
          make?: string | null;
          model?: string | null;
          model_year?: number | null;
          notes?: string | null;
          odometer_miles?: number | null;
          plate_state?: string | null;
          registration_expires_on?: string | null;
          status?: Database["public"]["Enums"]["equipment_status"];
          status_changed_at?: string | null;
          status_reason?: string | null;
          unit_number?: string;
          updated_at?: string;
          updated_by?: string | null;
          vin?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "trucks_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "trucks_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      violations: {
        Row: {
          assigned_to: string | null;
          created_at: string;
          created_by: string | null;
          description: string;
          details: NonNullable<Json>;
          detected_at: string;
          driver_id: string;
          ended_at: string | null;
          hos_calculation_id: string | null;
          hos_ruleset_version: string | null;
          id: string;
          occurred_at: string;
          over_by_min: number | null;
          related_event_ids: string[] | null;
          resolution_note: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          rule: Database["public"]["Enums"]["violation_rule"];
          severity: Database["public"]["Enums"]["violation_severity"];
          source: Database["public"]["Enums"]["violation_source"];
          status: Database["public"]["Enums"]["violation_status"];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          assigned_to?: string | null;
          created_at?: string;
          created_by?: string | null;
          description: string;
          details?: NonNullable<Json>;
          detected_at?: string;
          driver_id: string;
          ended_at?: string | null;
          hos_calculation_id?: string | null;
          hos_ruleset_version?: string | null;
          id?: string;
          occurred_at: string;
          over_by_min?: number | null;
          related_event_ids?: string[] | null;
          resolution_note?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          rule: Database["public"]["Enums"]["violation_rule"];
          severity: Database["public"]["Enums"]["violation_severity"];
          source: Database["public"]["Enums"]["violation_source"];
          status?: Database["public"]["Enums"]["violation_status"];
          updated_at?: string;
        };
        Update: {
          assigned_to?: string | null;
          created_at?: string;
          created_by?: string | null;
          description?: string;
          details?: NonNullable<Json>;
          detected_at?: string;
          driver_id?: string;
          ended_at?: string | null;
          hos_calculation_id?: string | null;
          hos_ruleset_version?: string | null;
          id?: string;
          occurred_at?: string;
          over_by_min?: number | null;
          related_event_ids?: string[] | null;
          resolution_note?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          rule?: Database["public"]["Enums"]["violation_rule"];
          severity?: Database["public"]["Enums"]["violation_severity"];
          source?: Database["public"]["Enums"]["violation_source"];
          status?: Database["public"]["Enums"]["violation_status"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "violations_assigned_to_fkey";
            columns: ["assigned_to"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "violations_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "violations_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "violations_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "violations_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "violations_hos_calculation_id_fkey";
            columns: ["hos_calculation_id"];
            isOneToOne: false;
            referencedRelation: "hos_calculations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "violations_hos_calculation_id_fkey";
            columns: ["hos_calculation_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_hos_latest";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "violations_resolved_by_fkey";
            columns: ["resolved_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      v_compliance_expirations: {
        Row: {
          days_remaining: number | null;
          document_id: string | null;
          expires_on: string | null;
          item: string | null;
          state: string | null;
          subject_id: string | null;
          subject_label: string | null;
          subject_type: string | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
      v_documents_list: {
        Row: {
          archived_at: string | null;
          document_type: Database["public"]["Enums"]["document_type"];
          driver_code: string | null;
          driver_id: string | null;
          driver_name: string | null;
          expires_on: string | null;
          expiry_days_remaining: number | null;
          expiry_state: string | null;
          file_name: string;
          id: string;
          issued_on: string | null;
          load_id: string | null;
          load_number: string | null;
          mime_type: string;
          notes: string | null;
          review_note: string | null;
          review_status: Database["public"]["Enums"]["document_review_status"];
          reviewed_at: string | null;
          reviewed_by: string | null;
          reviewer_name: string | null;
          search_text: string | null;
          sha256: string | null;
          size_bytes: number;
          storage_path: string;
          title: string;
          trailer_id: string | null;
          trailer_unit: string | null;
          truck_id: string | null;
          truck_unit: string | null;
          uploaded_at: string;
          uploaded_by: string;
          uploader_name: string | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "documents_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "documents_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "loads";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["active_load_id"];
          },
          {
            foreignKeyName: "documents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["active_load_id"];
          },
          {
            foreignKeyName: "documents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_loads_current";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_load_id_fkey";
            columns: ["load_id"];
            isOneToOne: false;
            referencedRelation: "v_loads_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_trailer_id_fkey";
            columns: ["trailer_id"];
            isOneToOne: false;
            referencedRelation: "trailers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_truck_id_fkey";
            columns: ["truck_id"];
            isOneToOne: false;
            referencedRelation: "trucks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_uploaded_by_fkey";
            columns: ["uploaded_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      v_driver_current_assignment: {
        Row: {
          assignment_id: string | null;
          assignment_role: string | null;
          driver_id: string | null;
          effective_from: string | null;
          partner_driver_id: string | null;
          partner_driver_name: string | null;
          trailer_id: string | null;
          trailer_unit: string | null;
          truck_id: string | null;
          truck_unit: string | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
      v_driver_current_status: {
        Row: {
          active_load_id: string | null;
          active_load_number: string | null;
          active_load_status: Database["public"]["Enums"]["load_status"] | null;
          activity_state: string | null;
          availability: string | null;
          current_status: Database["public"]["Enums"]["duty_status"] | null;
          dispatcher_id: string | null;
          driver_code: string;
          driver_id: string;
          employment_status: Database["public"]["Enums"]["employment_status"];
          full_name: string;
          has_active_load: boolean | null;
          previous_status: Database["public"]["Enums"]["duty_status"] | null;
          status_since: string | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "drivers_dispatcher_id_fkey";
            columns: ["dispatcher_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      v_driver_hos_latest: {
        Row: {
          alert_level: Database["public"]["Enums"]["hos_alert_level"];
          as_of: string;
          break_remaining_min: number;
          can_drive: boolean;
          computed_at: string;
          current_status: Database["public"]["Enums"]["duty_status"] | null;
          current_status_since: string | null;
          cycle_remaining_min: number;
          cycle_used_min: number;
          drive_remaining_min: number;
          driver_id: string;
          id: string;
          input_hash: string;
          limiting_factor: string | null;
          next_reset_at: string | null;
          restart_34_at: string | null;
          result: NonNullable<Json>;
          ruleset_version: string;
          shift_ends_at: string | null;
          shift_remaining_min: number;
          shift_started_at: string | null;
          violation_count: number;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "hos_calculations_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "hos_calculations_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "hos_calculations_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
        ];
      };
      v_drivers_list: {
        Row: {
          active_load_id: string | null;
          active_load_number: string | null;
          activity_state: string | null;
          assignment_id: string | null;
          assignment_role: string | null;
          availability: string | null;
          cdl_class: Database["public"]["Enums"]["cdl_class"] | null;
          cdl_days_remaining: number | null;
          cdl_expires_on: string;
          cdl_expiry_state: string | null;
          cdl_number: string;
          cdl_state: string;
          co_driver_id: string | null;
          co_driver_name: string | null;
          created_at: string;
          current_status: Database["public"]["Enums"]["duty_status"] | null;
          dispatcher_id: string | null;
          dispatcher_name: string | null;
          driver_code: string;
          email: string | null;
          employment_status: Database["public"]["Enums"]["employment_status"];
          full_name: string;
          has_active_load: boolean | null;
          hire_date: string | null;
          home_state: string | null;
          id: string;
          medical_card_expires_on: string | null;
          medical_days_remaining: number | null;
          medical_expiry_state: string | null;
          notes: string | null;
          phone: string | null;
          status_since: string | null;
          termination_date: string | null;
          timezone: string;
          trailer_id: string | null;
          trailer_unit: string | null;
          truck_id: string | null;
          truck_unit: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "drivers_dispatcher_id_fkey";
            columns: ["dispatcher_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      v_duty_events_effective: {
        Row: {
          adverse_driving: boolean;
          correction_id: string | null;
          created_at: string;
          created_by: string | null;
          driver_id: string;
          engine_hours: number | null;
          id: string;
          kind: Database["public"]["Enums"]["duty_event_kind"];
          latitude: number | null;
          location_text: string | null;
          longitude: number | null;
          notes: string | null;
          odometer_miles: number | null;
          origin: Database["public"]["Enums"]["duty_event_origin"];
          source_ref: string | null;
          special_category: Database["public"]["Enums"]["special_driving_category"];
          started_at: string;
          status: Database["public"]["Enums"]["duty_status"] | null;
          supersedes_event_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          adverse_driving?: boolean | null;
          correction_id?: string | null;
          created_at?: string | null;
          created_by?: string | null;
          driver_id?: string | null;
          engine_hours?: number | null;
          id?: string | null;
          kind?: Database["public"]["Enums"]["duty_event_kind"] | null;
          latitude?: number | null;
          location_text?: string | null;
          longitude?: number | null;
          notes?: string | null;
          odometer_miles?: number | null;
          origin?: Database["public"]["Enums"]["duty_event_origin"] | null;
          source_ref?: string | null;
          special_category?: Database["public"]["Enums"]["special_driving_category"] | null;
          started_at?: string | null;
          status?: Database["public"]["Enums"]["duty_status"] | null;
          supersedes_event_id?: string | null;
        };
        Update: {
          adverse_driving?: boolean | null;
          correction_id?: string | null;
          created_at?: string | null;
          created_by?: string | null;
          driver_id?: string | null;
          engine_hours?: number | null;
          id?: string | null;
          kind?: Database["public"]["Enums"]["duty_event_kind"] | null;
          latitude?: number | null;
          location_text?: string | null;
          longitude?: number | null;
          notes?: string | null;
          odometer_miles?: number | null;
          origin?: Database["public"]["Enums"]["duty_event_origin"] | null;
          source_ref?: string | null;
          special_category?: Database["public"]["Enums"]["special_driving_category"] | null;
          started_at?: string | null;
          status?: Database["public"]["Enums"]["duty_status"] | null;
          supersedes_event_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "duty_status_events_correction_id_fkey";
            columns: ["correction_id"];
            isOneToOne: false;
            referencedRelation: "duty_event_corrections";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "duty_status_events_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_supersedes_event_id_fkey";
            columns: ["supersedes_event_id"];
            isOneToOne: false;
            referencedRelation: "duty_status_events";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_supersedes_event_id_fkey";
            columns: ["supersedes_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_effective";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_supersedes_event_id_fkey";
            columns: ["supersedes_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_history";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_supersedes_event_id_fkey";
            columns: ["supersedes_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_history";
            referencedColumns: ["superseded_by"];
          },
        ];
      };
      v_duty_events_history: {
        Row: {
          adverse_driving: boolean;
          correction_id: string | null;
          created_at: string;
          created_by: string | null;
          driver_id: string;
          engine_hours: number | null;
          id: string;
          is_effective: boolean | null;
          kind: Database["public"]["Enums"]["duty_event_kind"];
          latitude: number | null;
          location_text: string | null;
          longitude: number | null;
          notes: string | null;
          odometer_miles: number | null;
          origin: Database["public"]["Enums"]["duty_event_origin"];
          source_ref: string | null;
          special_category: Database["public"]["Enums"]["special_driving_category"];
          started_at: string;
          status: Database["public"]["Enums"]["duty_status"] | null;
          superseded_by: string | null;
          supersedes_event_id: string | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "duty_status_events_correction_id_fkey";
            columns: ["correction_id"];
            isOneToOne: false;
            referencedRelation: "duty_event_corrections";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "duty_status_events_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_supersedes_event_id_fkey";
            columns: ["supersedes_event_id"];
            isOneToOne: false;
            referencedRelation: "duty_status_events";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_supersedes_event_id_fkey";
            columns: ["supersedes_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_effective";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_supersedes_event_id_fkey";
            columns: ["supersedes_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_history";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "duty_status_events_supersedes_event_id_fkey";
            columns: ["supersedes_event_id"];
            isOneToOne: false;
            referencedRelation: "v_duty_events_history";
            referencedColumns: ["superseded_by"];
          },
        ];
      };
      v_loads_current: {
        Row: {
          actual_delivery_at: string | null;
          actual_pickup_at: string | null;
          assigned_at: string | null;
          assignment_id: string | null;
          broker_mc: string | null;
          broker_name: string;
          broker_reference: string | null;
          cancelled_reason: string | null;
          co_driver_id: string | null;
          co_driver_name: string | null;
          commodity: string | null;
          created_at: string;
          created_by: string | null;
          deadhead_miles: number | null;
          delivery_address: string;
          delivery_at: string;
          delivery_city: string;
          delivery_facility: string | null;
          delivery_postal_code: string | null;
          delivery_state: string;
          driver_code: string | null;
          driver_id: string | null;
          driver_name: string | null;
          equipment_type: Database["public"]["Enums"]["trailer_type"] | null;
          id: string;
          load_number: string;
          miles: number | null;
          pickup_address: string;
          pickup_at: string;
          pickup_city: string;
          pickup_facility: string | null;
          pickup_postal_code: string | null;
          pickup_state: string;
          rate_cents: number;
          rate_per_mile: number | null;
          special_instructions: string | null;
          status: Database["public"]["Enums"]["load_status"];
          trailer_id: string | null;
          trailer_unit: string | null;
          truck_id: string | null;
          truck_unit: string | null;
          updated_at: string;
          updated_by: string | null;
          weight_lbs: number | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "load_assignments_co_driver_id_fkey";
            columns: ["co_driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_co_driver_id_fkey";
            columns: ["co_driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "load_assignments_co_driver_id_fkey";
            columns: ["co_driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "load_assignments_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_trailer_id_fkey";
            columns: ["trailer_id"];
            isOneToOne: false;
            referencedRelation: "trailers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_truck_id_fkey";
            columns: ["truck_id"];
            isOneToOne: false;
            referencedRelation: "trucks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "loads_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "loads_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      v_loads_list: {
        Row: {
          actual_delivery_at: string | null;
          actual_pickup_at: string | null;
          assigned_at: string | null;
          assignment_id: string | null;
          broker_mc: string | null;
          broker_name: string;
          broker_reference: string | null;
          cancelled_reason: string | null;
          co_driver_id: string | null;
          co_driver_name: string | null;
          commodity: string | null;
          created_at: string;
          created_by: string | null;
          deadhead_miles: number | null;
          delivery_address: string;
          delivery_at: string;
          delivery_city: string;
          delivery_facility: string | null;
          delivery_postal_code: string | null;
          delivery_state: string;
          delivery_timezone: string;
          driver_code: string | null;
          driver_dispatcher_id: string | null;
          driver_id: string | null;
          driver_name: string | null;
          equipment_type: Database["public"]["Enums"]["trailer_type"] | null;
          id: string;
          is_overdue: boolean | null;
          load_number: string;
          miles: number | null;
          pickup_address: string;
          pickup_at: string;
          pickup_city: string;
          pickup_facility: string | null;
          pickup_postal_code: string | null;
          pickup_state: string;
          pickup_timezone: string;
          rate_cents: number;
          rate_per_mile: number | null;
          special_instructions: string | null;
          status: Database["public"]["Enums"]["load_status"];
          trailer_id: string | null;
          trailer_unit: string | null;
          truck_id: string | null;
          truck_unit: string | null;
          updated_at: string;
          weight_lbs: number | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "drivers_dispatcher_id_fkey";
            columns: ["driver_dispatcher_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_co_driver_id_fkey";
            columns: ["co_driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_co_driver_id_fkey";
            columns: ["co_driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "load_assignments_co_driver_id_fkey";
            columns: ["co_driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "drivers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_driver_current_status";
            referencedColumns: ["driver_id"];
          },
          {
            foreignKeyName: "load_assignments_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "v_drivers_list";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_trailer_id_fkey";
            columns: ["trailer_id"];
            isOneToOne: false;
            referencedRelation: "trailers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "load_assignments_truck_id_fkey";
            columns: ["truck_id"];
            isOneToOne: false;
            referencedRelation: "trucks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "loads_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      v_recent_activity: {
        Row: {
          actor_id: string | null;
          actor_name: string | null;
          driver_id: string | null;
          entity_id: string | null;
          entity_table: string | null;
          kind: string | null;
          link_path: string | null;
          occurred_at: string | null;
          title: string | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
    };
    Functions: {
      ai_consume_request: { Args: { p_limit?: number }; Returns: Json };
      assign_driver_equipment: {
        Args: {
          p_co_driver_id?: string;
          p_driver_id: string;
          p_notes?: string;
          p_trailer_id?: string;
          p_truck_id?: string;
        };
        Returns: string;
      };
      assign_load: {
        Args: {
          p_co_driver_id?: string;
          p_driver_id: string;
          p_load_id: string;
          p_note?: string;
          p_trailer_id?: string;
          p_truck_id?: string;
        };
        Returns: string;
      };
      cancel_duty_correction: {
        Args: { p_id: string };
        Returns: {
          applied_event_id: string | null;
          cancelled_at: string | null;
          driver_id: string;
          id: string;
          kind: Database["public"]["Enums"]["correction_kind"];
          original_snapshot: Json | null;
          proposed_adverse_driving: boolean | null;
          proposed_location_text: string | null;
          proposed_notes: string | null;
          proposed_special_category: Database["public"]["Enums"]["special_driving_category"] | null;
          proposed_started_at: string | null;
          proposed_status: Database["public"]["Enums"]["duty_status"] | null;
          reason: string;
          requested_at: string;
          requested_by: string;
          review_note: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          status: Database["public"]["Enums"]["approval_status"];
          target_event_id: string | null;
        };
        SetofOptions: {
          from: "*";
          to: "duty_event_corrections";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      change_load_status: {
        Args: {
          p_load_id: string;
          p_note?: string;
          p_status: Database["public"]["Enums"]["load_status"];
        };
        Returns: Database["public"]["Enums"]["load_status"];
      };
      end_driver_assignment: {
        Args: { p_assignment_id: string; p_notes?: string };
        Returns: undefined;
      };
      finalize_document_upload: {
        Args: { p_intent_id: string; p_sha256: string };
        Returns: string;
      };
      get_dashboard_stats: { Args: { p_scope?: string }; Returns: Json };
      get_fleet_activity: {
        Args: { p_days?: number; p_scope?: string };
        Returns: {
          day: string;
          driving_hours: number;
          loads_created: number;
          loads_delivered: number;
          loads_picked_up: number;
          on_duty_hours: number;
        }[];
      };
      get_safety_log_reviews_due: {
        Args: { p_days?: number };
        Returns: {
          driver_code: string;
          driver_id: string;
          events_in_window: number;
          full_name: string;
          last_event_at: string;
          last_reviewed_through: string;
        }[];
      };
      hos_board_events: {
        Args: { p_driver_ids: string[]; p_from: string };
        Returns: {
          driver_id: string;
          events: Json;
        }[];
      };
      hos_insert_notifications: { Args: { p_rows: Json }; Returns: number };
      hos_stale_drivers: {
        Args: { p_driver_ids?: string[]; p_limit?: number; p_max_age_minutes?: number };
        Returns: {
          driver_id: string;
          last_computed_at: string;
        }[];
      };
      import_eld_duty_events: {
        Args: { p_rows: Json };
        Returns: {
          event_id: string;
          inserted: boolean;
          row_no: number;
        }[];
      };
      log_audit_event: {
        Args: { p_action: string; p_context?: Json; p_record_id?: string; p_table?: string };
        Returns: number;
      };
      login_throttle_check: {
        Args: { p_email: string; p_ip: string; p_max_failures?: number; p_window_seconds?: number };
        Returns: number;
      };
      login_throttle_record: {
        Args: { p_email: string; p_ip: string; p_succeeded: boolean };
        Returns: undefined;
      };
      ops_hos_recheck_candidates: {
        Args: { p_limit?: number };
        Returns: {
          driver_id: string;
          last_computed_at: string;
        }[];
      };
      ops_job_begin: { Args: { p_job: string; p_min_interval_seconds?: number }; Returns: Json };
      ops_job_finish: {
        Args: { p_details?: Json; p_run_id: number; p_status: string };
        Returns: undefined;
      };
      ops_orphan_storage_objects: {
        Args: { p_limit?: number; p_min_age_hours?: number };
        Returns: {
          created_at: string;
          name: string;
        }[];
      };
      ops_prune_ai_request_log: {
        Args: { p_keep_hours?: number; p_limit?: number };
        Returns: number;
      };
      ops_prune_hos_snapshots: {
        Args: { p_keep_alert_days?: number; p_keep_days?: number; p_limit?: number };
        Returns: number;
      };
      report_compliance_events: {
        Args: { p_from: string; p_to: string };
        Returns: {
          category: string;
          event_type: string;
          events: number;
          outcome: string;
        }[];
      };
      report_delivery_performance: {
        Args: { p_from: string; p_grace_minutes?: number; p_to: string };
        Returns: {
          actual_delivery_at: string;
          broker_name: string;
          delivery_at: string;
          driver_id: string;
          driver_label: string;
          load_id: string;
          load_number: string;
          minutes_late: number;
          on_time: boolean;
        }[];
      };
      report_driver_activity: {
        Args: { p_from: string; p_to: string };
        Returns: {
          drive_hours: number;
          driver_code: string;
          driver_id: string;
          driver_name: string;
          employment_status: Database["public"]["Enums"]["employment_status"];
          loaded_miles: number;
          loads_delivered: number;
          off_duty_hours: number;
          on_duty_hours: number;
          on_duty_total_hours: number;
          sleeper_hours: number;
        }[];
      };
      report_hos_usage: {
        Args: { p_from: string; p_to: string };
        Returns: {
          avg_drive_hours: number;
          avg_on_duty_hours: number;
          days_in_range: number;
          days_worked: number;
          drive_hours: number;
          driver_code: string;
          driver_id: string;
          driver_name: string;
          hos_violations: number;
          max_drive_hours: number;
          max_on_duty_hours: number;
          min_cycle_remaining_min: number;
          min_drive_remaining_min: number;
          near_limit: boolean;
          on_duty_total_hours: number;
          snapshots: number;
          warning_snapshots: number;
        }[];
      };
      report_load_performance: {
        Args: { p_from: string; p_to: string };
        Returns: {
          avg_actual_transit_hours: number;
          avg_planned_transit_hours: number;
          delivered_with_actuals: number;
          loaded_miles: number;
          loads: number;
          revenue_cents: number;
          status: Database["public"]["Enums"]["load_status"];
        }[];
      };
      report_miles_driven: {
        Args: { p_from: string; p_to: string };
        Returns: {
          deadhead_miles: number;
          dimension: string;
          loaded_miles: number;
          loads: number;
          loads_missing_deadhead: number;
          loads_missing_miles: number;
          subject_id: string;
          subject_label: string;
          total_miles: number;
        }[];
      };
      report_revenue: {
        Args: { p_from: string; p_to: string };
        Returns: {
          avg_revenue_cents: number;
          dimension: string;
          loaded_miles: number;
          loads: number;
          loads_with_miles: number;
          revenue_cents: number;
          revenue_per_mile: number;
          subject_id: string;
          subject_label: string;
        }[];
      };
      review_duty_correction: {
        Args: {
          p_decision: Database["public"]["Enums"]["approval_status"];
          p_id: string;
          p_note?: string;
        };
        Returns: {
          applied_event_id: string | null;
          cancelled_at: string | null;
          driver_id: string;
          id: string;
          kind: Database["public"]["Enums"]["correction_kind"];
          original_snapshot: Json | null;
          proposed_adverse_driving: boolean | null;
          proposed_location_text: string | null;
          proposed_notes: string | null;
          proposed_special_category: Database["public"]["Enums"]["special_driving_category"] | null;
          proposed_started_at: string | null;
          proposed_status: Database["public"]["Enums"]["duty_status"] | null;
          reason: string;
          requested_at: string;
          requested_by: string;
          review_note: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          status: Database["public"]["Enums"]["approval_status"];
          target_event_id: string | null;
        };
        SetofOptions: {
          from: "*";
          to: "duty_event_corrections";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      sync_document_expiry_alerts: { Args: { p_min_interval_minutes?: number }; Returns: Json };
      unassign_load: { Args: { p_load_id: string; p_note?: string }; Returns: undefined };
    };
    Enums: {
      app_role: "admin" | "dispatcher" | "safety";
      approval_status: "pending" | "approved" | "rejected" | "cancelled";
      cdl_class: "A" | "B" | "C";
      correction_kind: "edit" | "insert" | "void";
      document_analysis_status: "completed" | "refused" | "truncated" | "failed";
      document_review_status: "pending" | "approved" | "rejected";
      document_type:
        | "bol"
        | "pod"
        | "rate_confirmation"
        | "cdl"
        | "medical_card"
        | "insurance"
        | "inspection_report"
        | "registration"
        | "other";
      duty_event_kind: "status_change" | "void";
      duty_event_origin: "manual" | "eld_import" | "correction";
      duty_status: "off_duty" | "sleeper_berth" | "driving" | "on_duty_not_driving";
      employment_status: "active" | "on_leave" | "inactive" | "terminated";
      equipment_status: "active" | "in_shop" | "out_of_service" | "retired";
      hos_alert_level: "ok" | "warning" | "out_of_hours" | "violation";
      hos_cycle_rule: "us_60_7" | "us_70_8";
      load_status:
        | "available"
        | "assigned"
        | "dispatched"
        | "picked_up"
        | "in_transit"
        | "delivered"
        | "cancelled";
      notification_severity: "info" | "warning" | "critical";
      notification_type:
        | "hos_warning"
        | "hos_violation"
        | "document_expiring"
        | "cdl_expiring"
        | "correction_requested"
        | "correction_reviewed"
        | "load_status"
        | "safety_review_assigned"
        | "system";
      safety_review_outcome:
        | "no_action"
        | "coaching"
        | "written_warning"
        | "corrective_action"
        | "escalated";
      safety_review_status: "open" | "in_progress" | "closed";
      safety_review_type:
        | "log_review"
        | "violation_investigation"
        | "document_review"
        | "driver_compliance";
      special_driving_category: "none" | "personal_conveyance" | "yard_move";
      trailer_type:
        | "dry_van"
        | "reefer"
        | "flatbed"
        | "step_deck"
        | "tanker"
        | "container"
        | "other";
      violation_rule:
        | "hos_11_hour_driving"
        | "hos_14_hour_window"
        | "hos_30_min_break"
        | "hos_60_7_cycle"
        | "hos_70_8_cycle"
        | "missing_log"
        | "form_and_manner"
        | "cdl_expired"
        | "medical_card_expired"
        | "other";
      violation_severity: "low" | "medium" | "high" | "critical";
      violation_source: "hos_engine" | "manual" | "roadside_inspection" | "audit";
      violation_status: "open" | "under_review" | "confirmed" | "dismissed" | "resolved";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "dispatcher", "safety"],
      approval_status: ["pending", "approved", "rejected", "cancelled"],
      cdl_class: ["A", "B", "C"],
      correction_kind: ["edit", "insert", "void"],
      document_analysis_status: ["completed", "refused", "truncated", "failed"],
      document_review_status: ["pending", "approved", "rejected"],
      document_type: [
        "bol",
        "pod",
        "rate_confirmation",
        "cdl",
        "medical_card",
        "insurance",
        "inspection_report",
        "registration",
        "other",
      ],
      duty_event_kind: ["status_change", "void"],
      duty_event_origin: ["manual", "eld_import", "correction"],
      duty_status: ["off_duty", "sleeper_berth", "driving", "on_duty_not_driving"],
      employment_status: ["active", "on_leave", "inactive", "terminated"],
      equipment_status: ["active", "in_shop", "out_of_service", "retired"],
      hos_alert_level: ["ok", "warning", "out_of_hours", "violation"],
      hos_cycle_rule: ["us_60_7", "us_70_8"],
      load_status: [
        "available",
        "assigned",
        "dispatched",
        "picked_up",
        "in_transit",
        "delivered",
        "cancelled",
      ],
      notification_severity: ["info", "warning", "critical"],
      notification_type: [
        "hos_warning",
        "hos_violation",
        "document_expiring",
        "cdl_expiring",
        "correction_requested",
        "correction_reviewed",
        "load_status",
        "safety_review_assigned",
        "system",
      ],
      safety_review_outcome: [
        "no_action",
        "coaching",
        "written_warning",
        "corrective_action",
        "escalated",
      ],
      safety_review_status: ["open", "in_progress", "closed"],
      safety_review_type: [
        "log_review",
        "violation_investigation",
        "document_review",
        "driver_compliance",
      ],
      special_driving_category: ["none", "personal_conveyance", "yard_move"],
      trailer_type: ["dry_van", "reefer", "flatbed", "step_deck", "tanker", "container", "other"],
      violation_rule: [
        "hos_11_hour_driving",
        "hos_14_hour_window",
        "hos_30_min_break",
        "hos_60_7_cycle",
        "hos_70_8_cycle",
        "missing_log",
        "form_and_manner",
        "cdl_expired",
        "medical_card_expired",
        "other",
      ],
      violation_severity: ["low", "medium", "high", "critical"],
      violation_source: ["hos_engine", "manual", "roadside_inspection", "audit"],
      violation_status: ["open", "under_review", "confirmed", "dismissed", "resolved"],
    },
  },
} as const;
