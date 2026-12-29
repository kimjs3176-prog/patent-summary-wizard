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
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      admin_credentials: {
        Row: {
          id: number
          password_hash: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id?: number
          password_hash: string
          updated_at?: string
        }
        Update: {
          id?: number
          password_hash?: string
          updated_at?: string
        }
        Relationships: []
      }
      daily_visits: {
        Row: {
          updated_at: string
          visit_count: number
          visit_date: string
        }
        ComputedFields: never
        Insert: {
          updated_at?: string
          visit_count?: number
          visit_date: string
        }
        Update: {
          updated_at?: string
          visit_count?: number
          visit_date?: string
        }
        Relationships: []
      }
      edge_rate_limits: {
        Row: {
          bucket: string
          identifier: string
          request_count: number
          window_start: string
        }
        ComputedFields: never
        Insert: {
          bucket: string
          identifier: string
          request_count?: number
          window_start: string
        }
        Update: {
          bucket?: string
          identifier?: string
          request_count?: number
          window_start?: string
        }
        Relationships: []
      }
      featured_patents: {
        Row: {
          category: string | null
          contact_info: string | null
          created_at: string
          description: string | null
          display_order: number
          id: string
          is_active: boolean
          patent_number: string
          recommendation_reason: string | null
          thumbnail_url: string | null
          title: string
          transfer_status: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category?: string | null
          contact_info?: string | null
          created_at?: string
          description?: string | null
          display_order?: number
          id?: string
          is_active?: boolean
          patent_number: string
          recommendation_reason?: string | null
          thumbnail_url?: string | null
          title: string
          transfer_status?: string | null
          updated_at?: string
        }
        Update: {
          category?: string | null
          contact_info?: string | null
          created_at?: string
          description?: string | null
          display_order?: number
          id?: string
          is_active?: boolean
          patent_number?: string
          recommendation_reason?: string | null
          thumbnail_url?: string | null
          title?: string
          transfer_status?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      market_reference: {
        Row: {
          base_value_eok: number
          base_year: number
          cagr: number
          created_at: string
          label: string
          market_key: string
          source: string | null
          source_url: string | null
          status: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          base_value_eok: number
          base_year: number
          cagr: number
          created_at?: string
          label: string
          market_key: string
          source?: string | null
          source_url?: string | null
          status?: string
          verified_at?: string | null
        }
        Update: {
          base_value_eok?: number
          base_year?: number
          cagr?: number
          created_at?: string
          label?: string
          market_key?: string
          source?: string | null
          source_url?: string | null
          status?: string
          verified_at?: string | null
        }
        Relationships: []
      }
      notices: {
        Row: {
          content: string | null
          created_at: string
          display_order: number
          id: string
          importance: string
          is_active: boolean
          is_pinned: boolean
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          content?: string | null
          created_at?: string
          display_order?: number
          id?: string
          importance?: string
          is_active?: boolean
          is_pinned?: boolean
          title: string
          updated_at?: string
        }
        Update: {
          content?: string | null
          created_at?: string
          display_order?: number
          id?: string
          importance?: string
          is_active?: boolean
          is_pinned?: boolean
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      patent_ai_cache: {
        Row: {
          analysis_mode: string
          cache_version: string
          created_at: string
          id: string
          patent_number: string
          summary_content: string
        }
        ComputedFields: never
        Insert: {
          analysis_mode?: string
          cache_version?: string
          created_at?: string
          id?: string
          patent_number: string
          summary_content: string
        }
        Update: {
          analysis_mode?: string
          cache_version?: string
          created_at?: string
          id?: string
          patent_number?: string
          summary_content?: string
        }
        Relationships: []
      }
      patent_analysis_case_runs: {
        Row: {
          analysis_kind: string
          created_at: string
          id: string
          patent_key: string
          policy_version: string
          reference_case_ids: string[]
          result_hash: string | null
          source_hash: string | null
          validation: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          analysis_kind: string
          created_at?: string
          id?: string
          patent_key: string
          policy_version: string
          reference_case_ids?: string[]
          result_hash?: string | null
          source_hash?: string | null
          validation?: NonNullable<Json>
        }
        Update: {
          analysis_kind?: string
          created_at?: string
          id?: string
          patent_key?: string
          policy_version?: string
          reference_case_ids?: string[]
          result_hash?: string | null
          source_hash?: string | null
          validation?: NonNullable<Json>
        }
        Relationships: []
      }
      patent_analysis_cases: {
        Row: {
          evidence: NonNullable<Json>
          field_id: string
          id: string
          identity_keys: string[]
          ipc_prefix: string
          patent_key: string
          policy_version: string
          source_hash: string
          status: string
          updated_at: string
          validation: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          evidence?: NonNullable<Json>
          field_id: string
          id?: string
          identity_keys?: string[]
          ipc_prefix: string
          patent_key: string
          policy_version: string
          source_hash: string
          status?: string
          updated_at?: string
          validation?: NonNullable<Json>
        }
        Update: {
          evidence?: NonNullable<Json>
          field_id?: string
          id?: string
          identity_keys?: string[]
          ipc_prefix?: string
          patent_key?: string
          policy_version?: string
          source_hash?: string
          status?: string
          updated_at?: string
          validation?: NonNullable<Json>
        }
        Relationships: []
      }
      patent_data_cache: {
        Row: {
          cache_version: string
          created_at: string
          id: string
          patent_data: NonNullable<Json>
          patent_number: string
          related_patents: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          cache_version?: string
          created_at?: string
          id?: string
          patent_data?: NonNullable<Json>
          patent_number: string
          related_patents?: NonNullable<Json>
        }
        Update: {
          cache_version?: string
          created_at?: string
          id?: string
          patent_data?: NonNullable<Json>
          patent_number?: string
          related_patents?: NonNullable<Json>
        }
        Relationships: []
      }
      patent_score_cache: {
        Row: {
          analysis: string | null
          business_reason: string | null
          business_score: number
          created_at: string
          id: string
          market_reason: string | null
          market_score: number
          patent_number: string
          score_version: string | null
          technology_reason: string | null
          technology_score: number
          total_score: number
          trl: number
          trl_reason: string | null
        }
        ComputedFields: never
        Insert: {
          analysis?: string | null
          business_reason?: string | null
          business_score: number
          created_at?: string
          id?: string
          market_reason?: string | null
          market_score: number
          patent_number: string
          score_version?: string | null
          technology_reason?: string | null
          technology_score: number
          total_score: number
          trl?: number
          trl_reason?: string | null
        }
        Update: {
          analysis?: string | null
          business_reason?: string | null
          business_score?: number
          created_at?: string
          id?: string
          market_reason?: string | null
          market_score?: number
          patent_number?: string
          score_version?: string | null
          technology_reason?: string | null
          technology_score?: number
          total_score?: number
          trl?: number
          trl_reason?: string | null
        }
        Relationships: []
      }
      patent_search_events: {
        Row: {
          id: number
          patent_number: string
          patent_title: string | null
          searched_at: string
        }
        ComputedFields: never
        Insert: {
          id?: number
          patent_number: string
          patent_title?: string | null
          searched_at?: string
        }
        Update: {
          id?: number
          patent_number?: string
          patent_title?: string | null
          searched_at?: string
        }
        Relationships: []
      }
      patent_search_stats: {
        Row: {
          created_at: string
          id: string
          last_searched_at: string
          patent_number: string
          patent_title: string | null
          search_count: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          last_searched_at?: string
          patent_number: string
          patent_title?: string | null
          search_count?: number
        }
        Update: {
          created_at?: string
          id?: string
          last_searched_at?: string
          patent_number?: string
          patent_title?: string | null
          search_count?: number
        }
        Relationships: []
      }
      potential_patents: {
        Row: {
          acquired_year: number | null
          application_number: string
          created_at: string
          grade: string | null
          id: string
          is_active: boolean
          registration_date: string | null
          registration_number: string | null
          right_type: string | null
          title: string
          years_since: number | null
        }
        ComputedFields: never
        Insert: {
          acquired_year?: number | null
          application_number: string
          created_at?: string
          grade?: string | null
          id?: string
          is_active?: boolean
          registration_date?: string | null
          registration_number?: string | null
          right_type?: string | null
          title: string
          years_since?: number | null
        }
        Update: {
          acquired_year?: number | null
          application_number?: string
          created_at?: string
          grade?: string | null
          id?: string
          is_active?: boolean
          registration_date?: string | null
          registration_number?: string | null
          right_type?: string | null
          title?: string
          years_since?: number | null
        }
        Relationships: []
      }
      product_image_cache: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          images: NonNullable<Json>
          keywords: NonNullable<Json>
          patent_number: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at?: string
          id?: string
          images?: NonNullable<Json>
          keywords?: NonNullable<Json>
          patent_number: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          images?: NonNullable<Json>
          keywords?: NonNullable<Json>
          patent_number?: string
        }
        Relationships: []
      }
      rda_patents_cache: {
        Row: {
          category: string
          fetched_at: string
          id: string
          patents: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          category: string
          fetched_at?: string
          id?: string
          patents?: NonNullable<Json>
        }
        Update: {
          category?: string
          fetched_at?: string
          id?: string
          patents?: NonNullable<Json>
        }
        Relationships: []
      }
      satisfaction_surveys: {
        Row: {
          comment: string | null
          created_at: string
          id: string
          patent_number: string | null
          rating: number
        }
        ComputedFields: never
        Insert: {
          comment?: string | null
          created_at?: string
          id?: string
          patent_number?: string | null
          rating: number
        }
        Update: {
          comment?: string | null
          created_at?: string
          id?: string
          patent_number?: string | null
          rating?: number
        }
        Relationships: []
      }
      site_settings: {
        Row: {
          id: string
          key: string
          updated_at: string
          value: string | null
        }
        ComputedFields: never
        Insert: {
          id?: string
          key: string
          updated_at?: string
          value?: string | null
        }
        Update: {
          id?: string
          key?: string
          updated_at?: string
          value?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      check_rate_limit: {
        Args: {
          _bucket: string
          _identifier: string
          _limit: number
          _window_seconds: number
        }
        Returns: boolean
      }
      get_cached_scores: {
        Args: { p_numbers: string[] }
        Returns: {
          patent_number: string
          total_score: number
          trl: number
        }[]
      }
      get_monthly_popular_searches: {
        Args: { p_limit?: number }
        Returns: {
          patent_number: string
          patent_title: string
          search_count: number
        }[]
      }
      get_satisfaction_comments: {
        Args: { p_limit?: number }
        Returns: {
          comment: string
          created_at: string
          patent_number: string
          rating: number
        }[]
      }
      get_satisfaction_stats: {
        Args: Record<PropertyKey, never>
        Returns: {
          avg_rating: number
          bucket: string
          period: string
          r1: number
          r2: number
          r3: number
          r4: number
          r5: number
          responses: number
        }[]
      }
      increment_daily_visit: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      peek_rate_limit: {
        Args: {
          _bucket: string
          _identifier: string
          _limit: number
          _window_seconds: number
        }
        Returns: boolean
      }
      submit_satisfaction: {
        Args: { p_comment?: string; p_patent_number?: string; p_rating: number }
        Returns: undefined
      }
      upsert_search_stat: {
        Args: { p_patent_number: string; p_patent_title?: string }
        Returns: undefined
      }
    }
    Enums: {
      [_ in never]: never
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
    Enums: {},
  },
} as const
