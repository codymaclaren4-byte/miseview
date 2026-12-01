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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      ai_usage: {
        Row: {
          cost_usd: number
          created_at: string
          feature: string
          id: number
          input_tokens: number
          invoice_id: string | null
          model: string | null
          org_id: string
          output_tokens: number
          pages: number
        }
        Insert: {
          cost_usd?: number
          created_at?: string
          feature: string
          id?: never
          input_tokens?: number
          invoice_id?: string | null
          model?: string | null
          org_id: string
          output_tokens?: number
          pages?: number
        }
        Update: {
          cost_usd?: number
          created_at?: string
          feature?: string
          id?: never
          input_tokens?: number
          invoice_id?: string | null
          model?: string | null
          org_id?: string
          output_tokens?: number
          pages?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_usage_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_usage_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          details: Json
          entity_id: string | null
          entity_type: string
          id: number
          org_id: string | null
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          details?: Json
          entity_id?: string | null
          entity_type: string
          id?: never
          org_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          details?: Json
          entity_id?: string | null
          entity_type?: string
          id?: never
          org_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      invitations: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string | null
          org_id: string
          revoked_at: string | null
          role: Database["public"]["Enums"]["member_role"]
          token_hash: string
        }
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          email: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          org_id: string
          revoked_at?: string | null
          role: Database["public"]["Enums"]["member_role"]
          token_hash: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          org_id?: string
          revoked_at?: string | null
          role?: Database["public"]["Enums"]["member_role"]
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "invitations_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_files: {
        Row: {
          bytes: number
          content_type: string
          created_at: string
          id: string
          invoice_id: string
          org_id: string
          pages: number
          position: number
          sha256: string
          storage_path: string
        }
        Insert: {
          bytes: number
          content_type: string
          created_at?: string
          id?: string
          invoice_id: string
          org_id: string
          pages?: number
          position: number
          sha256: string
          storage_path: string
        }
        Update: {
          bytes?: number
          content_type?: string
          created_at?: string
          id?: string
          invoice_id?: string
          org_id?: string
          pages?: number
          position?: number
          sha256?: string
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_files_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_files_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_lines: {
        Row: {
          catch_weight: boolean
          category: string
          confidence: string
          created_at: string
          description: string
          edited: boolean
          flags: string[]
          id: string
          invoice_id: string
          item_code: string | null
          kind: string
          line_total: number | null
          org_id: string
          pack_count: number | null
          pack_size: number | null
          pack_text: string | null
          pack_unit: string | null
          position: number
          quantity: number | null
          quantity_unit: string | null
          unit_price: number | null
          updated_at: string
        }
        Insert: {
          catch_weight?: boolean
          category?: string
          confidence?: string
          created_at?: string
          description: string
          edited?: boolean
          flags?: string[]
          id?: string
          invoice_id: string
          item_code?: string | null
          kind: string
          line_total?: number | null
          org_id: string
          pack_count?: number | null
          pack_size?: number | null
          pack_text?: string | null
          pack_unit?: string | null
          position: number
          quantity?: number | null
          quantity_unit?: string | null
          unit_price?: number | null
          updated_at?: string
        }
        Update: {
          catch_weight?: boolean
          category?: string
          confidence?: string
          created_at?: string
          description?: string
          edited?: boolean
          flags?: string[]
          id?: string
          invoice_id?: string
          item_code?: string | null
          kind?: string
          line_total?: number | null
          org_id?: string
          pack_count?: number | null
          pack_size?: number | null
          pack_text?: string | null
          pack_unit?: string | null
          position?: number
          quantity?: number | null
          quantity_unit?: string | null
          unit_price?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_lines_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_lines_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          approved_at: string | null
          attempts: number
          batch_id: string | null
          created_at: string
          currency: string | null
          due_date: string | null
          duplicate_of: string | null
          error: string | null
          extraction: Json | null
          flags: string[]
          id: string
          invoice_date: string | null
          invoice_number: string | null
          location_id: string
          model: string | null
          next_attempt_at: string | null
          org_id: string
          page_count: number | null
          processing_started_at: string | null
          reviewed_by: string | null
          status: Database["public"]["Enums"]["invoice_status"]
          subtotal: number | null
          supplier_id: string | null
          supplier_name: string | null
          tax: number | null
          total: number | null
          updated_at: string
          uploaded_by: string | null
        }
        Insert: {
          approved_at?: string | null
          attempts?: number
          batch_id?: string | null
          created_at?: string
          currency?: string | null
          due_date?: string | null
          duplicate_of?: string | null
          error?: string | null
          extraction?: Json | null
          flags?: string[]
          id?: string
          invoice_date?: string | null
          invoice_number?: string | null
          location_id: string
          model?: string | null
          next_attempt_at?: string | null
          org_id: string
          page_count?: number | null
          processing_started_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["invoice_status"]
          subtotal?: number | null
          supplier_id?: string | null
          supplier_name?: string | null
          tax?: number | null
          total?: number | null
          updated_at?: string
          uploaded_by?: string | null
        }
        Update: {
          approved_at?: string | null
          attempts?: number
          batch_id?: string | null
          created_at?: string
          currency?: string | null
          due_date?: string | null
          duplicate_of?: string | null
          error?: string | null
          extraction?: Json | null
          flags?: string[]
          id?: string
          invoice_date?: string | null
          invoice_number?: string | null
          location_id?: string
          model?: string | null
          next_attempt_at?: string | null
          org_id?: string
          page_count?: number | null
          processing_started_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["invoice_status"]
          subtotal?: number | null
          supplier_id?: string | null
          supplier_name?: string | null
          tax?: number | null
          total?: number | null
          updated_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_duplicate_of_fkey"
            columns: ["duplicate_of"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      locations: {
        Row: {
          active: boolean
          address: string | null
          created_at: string
          id: string
          name: string
          org_id: string
          timezone: string | null
          updated_at: string
        }
        Insert: {
          active?: boolean
          address?: string | null
          created_at?: string
          id?: string
          name: string
          org_id: string
          timezone?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          address?: string | null
          created_at?: string
          id?: string
          name?: string
          org_id?: string
          timezone?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "locations_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      memberships: {
        Row: {
          created_at: string
          org_id: string
          role: Database["public"]["Enums"]["member_role"]
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          org_id: string
          role: Database["public"]["Enums"]["member_role"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          org_id?: string
          role?: Database["public"]["Enums"]["member_role"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memberships_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          created_at: string
          created_by: string | null
          currency: string
          id: string
          name: string
          target_food_cost_pct: number
          timezone: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          currency?: string
          id?: string
          name: string
          target_food_cost_pct?: number
          timezone?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          currency?: string
          id?: string
          name?: string
          target_food_cost_pct?: number
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      plans: {
        Row: {
          active: boolean
          billing_interval: string
          code: string
          created_at: string
          currency: string
          entitlements: Json
          name: string
          price_cents_per_location: number
          stripe_price_id: string | null
          trial_days: number
        }
        Insert: {
          active?: boolean
          billing_interval?: string
          code: string
          created_at?: string
          currency?: string
          entitlements?: Json
          name: string
          price_cents_per_location: number
          stripe_price_id?: string | null
          trial_days?: number
        }
        Update: {
          active?: boolean
          billing_interval?: string
          code?: string
          created_at?: string
          currency?: string
          entitlements?: Json
          name?: string
          price_cents_per_location?: number
          stripe_price_id?: string | null
          trial_days?: number
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          full_name: string | null
          id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          full_name?: string | null
          id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          full_name?: string | null
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          cancel_at: string | null
          created_at: string
          current_period_end: string | null
          org_id: string
          plan_code: string
          quantity: number | null
          status: string
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          updated_at: string
        }
        Insert: {
          cancel_at?: string | null
          created_at?: string
          current_period_end?: string | null
          org_id: string
          plan_code: string
          quantity?: number | null
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
        }
        Update: {
          cancel_at?: string | null
          created_at?: string
          current_period_end?: string | null
          org_id?: string
          plan_code?: string
          quantity?: number | null
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: true
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_plan_code_fkey"
            columns: ["plan_code"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["code"]
          },
        ]
      }
      suppliers: {
        Row: {
          created_at: string
          id: string
          name: string
          name_key: string
          org_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          name_key: string
          org_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          name_key?: string
          org_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "suppliers_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_invitation: { Args: { p_token: string }; Returns: string }
      ai_allowance: {
        Args: { p_feature: string; p_org: string }
        Returns: {
          allowed: number
          used: number
        }[]
      }
      approve_invoice: { Args: { p_invoice: string }; Returns: undefined }
      can_purchase: { Args: { p_org: string }; Returns: boolean }
      create_organization: {
        Args: { p_location_name: string; p_name: string; p_timezone?: string }
        Returns: string
      }
      has_org_role: {
        Args: {
          p_org: string
          p_roles?: Database["public"]["Enums"]["member_role"][]
        }
        Returns: boolean
      }
      invoice_object_access: {
        Args: { p_for_upload: boolean; p_name: string }
        Returns: boolean
      }
      reopen_invoice: { Args: { p_invoice: string }; Returns: undefined }
      scanner_record_usage: {
        Args: {
          p_cost_usd: number
          p_input_tokens: number
          p_output_tokens: number
        }
        Returns: undefined
      }
      scanner_take_quota: {
        Args: {
          p_client: string
          p_daily_budget_usd: number
          p_day_limit: number
          p_global_day_scans: number
          p_hour_limit: number
        }
        Returns: string
      }
      shares_org_with: { Args: { p_user: string }; Returns: boolean }
      spending_by_month: {
        Args: { p_from: string; p_org: string; p_to: string }
        Returns: {
          amount: string
          group_key: string
          group_kind: string
          group_label: string
          invoice_count: number
          month: string
        }[]
      }
      spending_exclusions: {
        Args: { p_org: string }
        Returns: {
          amount: string
          invoice_count: number
          reason: string
        }[]
      }
    }
    Enums: {
      invoice_status:
        | "uploading"
        | "queued"
        | "processing"
        | "needs_review"
        | "approved"
        | "failed"
        | "rejected"
      member_role: "owner" | "manager" | "chef" | "employee"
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
      invoice_status: [
        "uploading",
        "queued",
        "processing",
        "needs_review",
        "approved",
        "failed",
        "rejected",
      ],
      member_role: ["owner", "manager", "chef", "employee"],
    },
  },
} as const