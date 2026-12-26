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
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      advisor_messages: {
        Row: {
          content: string
          created_at: string
          id: number
          org_id: string
          role: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          id?: never
          org_id: string
          role: string
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: never
          org_id?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "advisor_messages_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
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
        ComputedFields: never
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
      app_errors: {
        Row: {
          digest: string | null
          first_seen: string
          kind: string
          last_alerted_at: string | null
          last_seen: string
          message: string
          occurrences: number
          route: string | null
          signature: string
        }
        ComputedFields: never
        Insert: {
          digest?: string | null
          first_seen?: string
          kind: string
          last_alerted_at?: string | null
          last_seen?: string
          message: string
          occurrences?: number
          route?: string | null
          signature: string
        }
        Update: {
          digest?: string | null
          first_seen?: string
          kind?: string
          last_alerted_at?: string | null
          last_seen?: string
          message?: string
          occurrences?: number
          route?: string | null
          signature?: string
        }
        Relationships: []
      }
      audit_log: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          details: NonNullable<Json>
          entity_id: string | null
          entity_type: string
          id: number
          org_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          entity_id?: string | null
          entity_type: string
          id?: never
          org_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          entity_id?: string | null
          entity_type?: string
          id?: never
          org_id?: string | null
        }
        Relationships: []
      }
      equipment: {
        Row: {
          active: boolean
          capacity_qty: number | null
          capacity_unit: string | null
          change_every_days: number | null
          created_at: string
          id: string
          kind: string
          location_id: string
          name: string
          notes: string | null
          oil_density: number | null
          oil_ingredient_id: string | null
          oil_type: string | null
          org_id: string
          tracking: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          capacity_qty?: number | null
          capacity_unit?: string | null
          change_every_days?: number | null
          created_at?: string
          id?: string
          kind: string
          location_id: string
          name: string
          notes?: string | null
          oil_density?: number | null
          oil_ingredient_id?: string | null
          oil_type?: string | null
          org_id: string
          tracking?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          capacity_qty?: number | null
          capacity_unit?: string | null
          change_every_days?: number | null
          created_at?: string
          id?: string
          kind?: string
          location_id?: string
          name?: string
          notes?: string | null
          oil_density?: number | null
          oil_ingredient_id?: string | null
          oil_type?: string | null
          org_id?: string
          tracking?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "equipment_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "equipment_oil_ingredient_id_fkey"
            columns: ["oil_ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "equipment_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      equipment_menu_items: {
        Row: {
          equipment_id: string
          fried_qty: number
          fried_unit: string
          id: string
          menu_item_id: string
          org_id: string
        }
        ComputedFields: never
        Insert: {
          equipment_id: string
          fried_qty: number
          fried_unit: string
          id?: string
          menu_item_id: string
          org_id: string
        }
        Update: {
          equipment_id?: string
          fried_qty?: number
          fried_unit?: string
          id?: string
          menu_item_id?: string
          org_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "equipment_menu_items_equipment_id_fkey"
            columns: ["equipment_id"]
            isOneToOne: false
            referencedRelation: "equipment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "equipment_menu_items_menu_item_id_fkey"
            columns: ["menu_item_id"]
            isOneToOne: false
            referencedRelation: "menu_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "equipment_menu_items_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      ingredient_addons: {
        Row: {
          addon_recipe_id: string
          batches: number
          covers_qty: number
          covers_unit: string
          created_at: string
          created_by: string | null
          id: string
          ingredient_id: string
          org_id: string
          source: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          addon_recipe_id: string
          batches?: number
          covers_qty: number
          covers_unit: string
          created_at?: string
          created_by?: string | null
          id?: string
          ingredient_id: string
          org_id: string
          source?: string
          updated_at?: string
        }
        Update: {
          addon_recipe_id?: string
          batches?: number
          covers_qty?: number
          covers_unit?: string
          created_at?: string
          created_by?: string | null
          id?: string
          ingredient_id?: string
          org_id?: string
          source?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ingredient_addons_addon_recipe_id_fkey"
            columns: ["addon_recipe_id"]
            isOneToOne: false
            referencedRelation: "recipes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ingredient_addons_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ingredient_addons_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      ingredient_answers: {
        Row: {
          answer: string
          answered_at: string
          answered_by: string | null
          ingredient_id: string
          org_id: string
        }
        ComputedFields: never
        Insert: {
          answer: string
          answered_at?: string
          answered_by?: string | null
          ingredient_id: string
          org_id: string
        }
        Update: {
          answer?: string
          answered_at?: string
          answered_by?: string | null
          ingredient_id?: string
          org_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ingredient_answers_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: true
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ingredient_answers_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      ingredients: {
        Row: {
          archived: boolean
          category: string
          created_at: string
          density_g_per_ml: number | null
          dimension: string
          each_weight_g: number | null
          id: string
          name: string
          name_key: string
          not_food: boolean
          notes: string | null
          org_id: string
          updated_at: string
          yield_pct: number
        }
        ComputedFields: never
        Insert: {
          archived?: boolean
          category?: string
          created_at?: string
          density_g_per_ml?: number | null
          dimension: string
          each_weight_g?: number | null
          id?: string
          name: string
          name_key: string
          not_food?: boolean
          notes?: string | null
          org_id: string
          updated_at?: string
          yield_pct?: number
        }
        Update: {
          archived?: boolean
          category?: string
          created_at?: string
          density_g_per_ml?: number | null
          dimension?: string
          each_weight_g?: number | null
          id?: string
          name?: string
          name_key?: string
          not_food?: boolean
          notes?: string | null
          org_id?: string
          updated_at?: string
          yield_pct?: number
        }
        Relationships: [
          {
            foreignKeyName: "ingredients_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_requests: {
        Row: {
          created_at: string
          org_id: string
          provider: string
          requested_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          org_id: string
          provider: string
          requested_by?: string | null
        }
        Update: {
          created_at?: string
          org_id?: string
          provider?: string
          requested_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "integration_requests_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_counts: {
        Row: {
          count_date: string
          counted_by: string | null
          created_at: string
          food_value: number
          id: string
          location_id: string
          note: string | null
          org_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          count_date: string
          counted_by?: string | null
          created_at?: string
          food_value: number
          id?: string
          location_id: string
          note?: string | null
          org_id: string
          updated_at?: string
        }
        Update: {
          count_date?: string
          counted_by?: string | null
          created_at?: string
          food_value?: number
          id?: string
          location_id?: string
          note?: string | null
          org_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_counts_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_counts_org_id_fkey"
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
        ComputedFields: never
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
        ComputedFields: never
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
          cost_per_base: number | null
          created_at: string
          description: string
          edited: boolean
          flags: string[]
          id: string
          ingredient_id: string | null
          invoice_id: string
          item_code: string | null
          kind: string
          line_total: number | null
          match_source: string | null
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
        ComputedFields: never
        Insert: {
          catch_weight?: boolean
          category?: string
          confidence?: string
          cost_per_base?: number | null
          created_at?: string
          description: string
          edited?: boolean
          flags?: string[]
          id?: string
          ingredient_id?: string | null
          invoice_id: string
          item_code?: string | null
          kind: string
          line_total?: number | null
          match_source?: string | null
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
          cost_per_base?: number | null
          created_at?: string
          description?: string
          edited?: boolean
          flags?: string[]
          id?: string
          ingredient_id?: string | null
          invoice_id?: string
          item_code?: string | null
          kind?: string
          line_total?: number | null
          match_source?: string | null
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
            foreignKeyName: "invoice_lines_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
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
          user_confirmed: boolean
        }
        ComputedFields: never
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
          user_confirmed?: boolean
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
          user_confirmed?: boolean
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
        ComputedFields: never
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
        ComputedFields: never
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
      menu_item_aliases: {
        Row: {
          alias_key: string
          id: string
          menu_item_id: string
          org_id: string
        }
        ComputedFields: never
        Insert: {
          alias_key: string
          id?: string
          menu_item_id: string
          org_id: string
        }
        Update: {
          alias_key?: string
          id?: string
          menu_item_id?: string
          org_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "menu_item_aliases_menu_item_id_fkey"
            columns: ["menu_item_id"]
            isOneToOne: false
            referencedRelation: "menu_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "menu_item_aliases_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      menu_items: {
        Row: {
          active: boolean
          auto_added_at: string | null
          category: string | null
          created_at: string
          id: string
          name: string
          name_key: string
          org_id: string
          price: number | null
          recipe_id: string | null
          sales_category: string
          serving_qty: number
          serving_unit: string
          source: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          auto_added_at?: string | null
          category?: string | null
          created_at?: string
          id?: string
          name: string
          name_key: string
          org_id: string
          price?: number | null
          recipe_id?: string | null
          sales_category?: string
          serving_qty?: number
          serving_unit?: string
          source?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          auto_added_at?: string | null
          category?: string | null
          created_at?: string
          id?: string
          name?: string
          name_key?: string
          org_id?: string
          price?: number | null
          recipe_id?: string | null
          sales_category?: string
          serving_qty?: number
          serving_unit?: string
          source?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "menu_items_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "menu_items_recipe_id_fkey"
            columns: ["recipe_id"]
            isOneToOne: false
            referencedRelation: "recipes"
            referencedColumns: ["id"]
          },
        ]
      }
      oil_changes: {
        Row: {
          changed_at: string
          created_at: string
          equipment_id: string
          id: string
          logged_by: string | null
          note: string | null
          org_id: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          created_at?: string
          equipment_id: string
          id?: string
          logged_by?: string | null
          note?: string | null
          org_id: string
        }
        Update: {
          changed_at?: string
          created_at?: string
          equipment_id?: string
          id?: string
          logged_by?: string | null
          note?: string | null
          org_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "oil_changes_equipment_id_fkey"
            columns: ["equipment_id"]
            isOneToOne: false
            referencedRelation: "equipment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "oil_changes_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      ongoing_usage: {
        Row: {
          active: boolean
          created_at: string
          equipment_id: string | null
          id: string
          ingredient_id: string
          location_id: string | null
          note: string | null
          org_id: string
          quantity: number
          unit: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          equipment_id?: string | null
          id?: string
          ingredient_id: string
          location_id?: string | null
          note?: string | null
          org_id: string
          quantity: number
          unit: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          equipment_id?: string | null
          id?: string
          ingredient_id?: string
          location_id?: string | null
          note?: string | null
          org_id?: string
          quantity?: number
          unit?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ongoing_usage_equipment_id_fkey"
            columns: ["equipment_id"]
            isOneToOne: false
            referencedRelation: "equipment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ongoing_usage_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ongoing_usage_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ongoing_usage_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          beta_tester: boolean
          created_at: string
          created_by: string | null
          currency: string
          id: string
          name: string
          opened_on: string | null
          target_food_cost_pct: number
          timezone: string
          updated_at: string
          week_starts_on: number
        }
        ComputedFields: never
        Insert: {
          beta_tester?: boolean
          created_at?: string
          created_by?: string | null
          currency?: string
          id?: string
          name: string
          opened_on?: string | null
          target_food_cost_pct?: number
          timezone?: string
          updated_at?: string
          week_starts_on?: number
        }
        Update: {
          beta_tester?: boolean
          created_at?: string
          created_by?: string | null
          currency?: string
          id?: string
          name?: string
          opened_on?: string | null
          target_food_cost_pct?: number
          timezone?: string
          updated_at?: string
          week_starts_on?: number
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
          entitlements: NonNullable<Json>
          name: string
          price_cents_per_location: number
          stripe_price_id: string | null
          trial_days: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          billing_interval?: string
          code: string
          created_at?: string
          currency?: string
          entitlements?: NonNullable<Json>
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
          entitlements?: NonNullable<Json>
          name?: string
          price_cents_per_location?: number
          stripe_price_id?: string | null
          trial_days?: number
        }
        Relationships: []
      }
      pnl_weeks: {
        Row: {
          data: NonNullable<Json>
          frozen_at: string
          frozen_by: string | null
          id: string
          location_key: string
          org_id: string
          week_start: string
        }
        ComputedFields: never
        Insert: {
          data: NonNullable<Json>
          frozen_at?: string
          frozen_by?: string | null
          id?: string
          location_key: string
          org_id: string
          week_start: string
        }
        Update: {
          data?: NonNullable<Json>
          frozen_at?: string
          frozen_by?: string | null
          id?: string
          location_key?: string
          org_id?: string
          week_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "pnl_weeks_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_connections: {
        Row: {
          auto_menu_prices: boolean
          connected_by: string | null
          created_at: string
          id: string
          last_attempt_at: string | null
          last_error: string | null
          last_sync_at: string | null
          menu_new_items: number
          menu_prices_updated: number
          menu_synced_at: string | null
          merchant_id: string
          merchant_name: string | null
          org_id: string
          price_mode: string | null
          provider: string
          resync_from: string | null
          status: string
          sync_started_at: string | null
          synced_through: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auto_menu_prices?: boolean
          connected_by?: string | null
          created_at?: string
          id?: string
          last_attempt_at?: string | null
          last_error?: string | null
          last_sync_at?: string | null
          menu_new_items?: number
          menu_prices_updated?: number
          menu_synced_at?: string | null
          merchant_id: string
          merchant_name?: string | null
          org_id: string
          price_mode?: string | null
          provider: string
          resync_from?: string | null
          status?: string
          sync_started_at?: string | null
          synced_through?: string | null
          updated_at?: string
        }
        Update: {
          auto_menu_prices?: boolean
          connected_by?: string | null
          created_at?: string
          id?: string
          last_attempt_at?: string | null
          last_error?: string | null
          last_sync_at?: string | null
          menu_new_items?: number
          menu_prices_updated?: number
          menu_synced_at?: string | null
          merchant_id?: string
          merchant_name?: string | null
          org_id?: string
          price_mode?: string | null
          provider?: string
          resync_from?: string | null
          status?: string
          sync_started_at?: string | null
          synced_through?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_connections_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_location_links: {
        Row: {
          connection_id: string
          created_at: string
          external_location_id: string
          external_location_name: string | null
          location_id: string
          org_id: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          created_at?: string
          external_location_id: string
          external_location_name?: string | null
          location_id: string
          org_id: string
        }
        Update: {
          connection_id?: string
          created_at?: string
          external_location_id?: string
          external_location_name?: string | null
          location_id?: string
          org_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_location_links_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "pos_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_location_links_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: true
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_location_links_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_menu_seen: {
        Row: {
          first_seen_at: string
          item_key: string
          org_id: string
          provider: string
        }
        ComputedFields: never
        Insert: {
          first_seen_at?: string
          item_key: string
          org_id: string
          provider: string
        }
        Update: {
          first_seen_at?: string
          item_key?: string
          org_id?: string
          provider?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_menu_seen_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_tokens: {
        Row: {
          access_token_enc: string
          connection_id: string
          expires_at: string | null
          refresh_token_enc: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_token_enc: string
          connection_id: string
          expires_at?: string | null
          refresh_token_enc: string
          updated_at?: string
        }
        Update: {
          access_token_enc?: string
          connection_id?: string
          expires_at?: string | null
          refresh_token_enc?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_tokens_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: true
            referencedRelation: "pos_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          full_name: string | null
          id: string
          terms_accepted_at: string | null
          terms_version: string | null
          trial_used_at: string | null
          updated_at: string
          weekly_recap_email: boolean
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          full_name?: string | null
          id: string
          terms_accepted_at?: string | null
          terms_version?: string | null
          trial_used_at?: string | null
          updated_at?: string
          weekly_recap_email?: boolean
        }
        Update: {
          created_at?: string
          full_name?: string | null
          id?: string
          terms_accepted_at?: string | null
          terms_version?: string | null
          trial_used_at?: string | null
          updated_at?: string
          weekly_recap_email?: boolean
        }
        Relationships: []
      }
      recap_emails: {
        Row: {
          org_id: string
          sent_at: string
          status: string
          user_id: string
          week_start: string
        }
        ComputedFields: never
        Insert: {
          org_id: string
          sent_at?: string
          status?: string
          user_id: string
          week_start: string
        }
        Update: {
          org_id?: string
          sent_at?: string
          status?: string
          user_id?: string
          week_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "recap_emails_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      recipe_imports: {
        Row: {
          attempts: number
          batch_id: string | null
          content_type: string | null
          created_at: string
          created_by: string | null
          error: string | null
          file_name: string | null
          id: string
          next_attempt_at: string | null
          org_id: string
          page_count: number | null
          processing_started_at: string | null
          recipe_count: number | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          batch_id?: string | null
          content_type?: string | null
          created_at?: string
          created_by?: string | null
          error?: string | null
          file_name?: string | null
          id?: string
          next_attempt_at?: string | null
          org_id: string
          page_count?: number | null
          processing_started_at?: string | null
          recipe_count?: number | null
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          batch_id?: string | null
          content_type?: string | null
          created_at?: string
          created_by?: string | null
          error?: string | null
          file_name?: string | null
          id?: string
          next_attempt_at?: string | null
          org_id?: string
          page_count?: number | null
          processing_started_at?: string | null
          recipe_count?: number | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "recipe_imports_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      recipe_lines: {
        Row: {
          id: string
          ingredient_id: string | null
          note: string | null
          org_id: string
          position: number
          quantity: number | null
          raw_text: string | null
          recipe_id: string
          sub_recipe_id: string | null
          unit: string | null
        }
        ComputedFields: never
        Insert: {
          id?: string
          ingredient_id?: string | null
          note?: string | null
          org_id: string
          position: number
          quantity?: number | null
          raw_text?: string | null
          recipe_id: string
          sub_recipe_id?: string | null
          unit?: string | null
        }
        Update: {
          id?: string
          ingredient_id?: string | null
          note?: string | null
          org_id?: string
          position?: number
          quantity?: number | null
          raw_text?: string | null
          recipe_id?: string
          sub_recipe_id?: string | null
          unit?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "recipe_lines_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recipe_lines_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recipe_lines_recipe_id_fkey"
            columns: ["recipe_id"]
            isOneToOne: false
            referencedRelation: "recipes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recipe_lines_sub_recipe_id_fkey"
            columns: ["sub_recipe_id"]
            isOneToOne: false
            referencedRelation: "recipes"
            referencedColumns: ["id"]
          },
        ]
      }
      recipes: {
        Row: {
          category: string | null
          covers_note: string | null
          covers_qty: number | null
          covers_unit: string | null
          created_at: string
          created_by: string | null
          id: string
          import_id: string | null
          is_plate: boolean
          is_prep: boolean
          name: string
          name_key: string
          notes: string | null
          org_id: string
          source: string
          status: string
          updated_at: string
          yield_qty: number
          yield_unit: string
        }
        ComputedFields: never
        Insert: {
          category?: string | null
          covers_note?: string | null
          covers_qty?: number | null
          covers_unit?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          import_id?: string | null
          is_plate?: boolean
          is_prep?: boolean
          name: string
          name_key: string
          notes?: string | null
          org_id: string
          source?: string
          status?: string
          updated_at?: string
          yield_qty?: number
          yield_unit?: string
        }
        Update: {
          category?: string | null
          covers_note?: string | null
          covers_qty?: number | null
          covers_unit?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          import_id?: string | null
          is_plate?: boolean
          is_prep?: boolean
          name?: string
          name_key?: string
          notes?: string | null
          org_id?: string
          source?: string
          status?: string
          updated_at?: string
          yield_qty?: number
          yield_unit?: string
        }
        Relationships: [
          {
            foreignKeyName: "recipes_import_fk"
            columns: ["import_id"]
            isOneToOne: false
            referencedRelation: "recipe_imports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recipes_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_imports: {
        Row: {
          event_invoice_id: string | null
          created_at: string
          created_by: string | null
          file_name: string
          file_sha256: string
          id: string
          location_id: string
          mapping: NonNullable<Json>
          net_sales: number
          org_id: string
          period_end: string
          period_start: string
          row_count: number
          source: string
        }
        ComputedFields: never
        Insert: {
          event_invoice_id?: string | null
          created_at?: string
          created_by?: string | null
          file_name: string
          file_sha256: string
          id?: string
          location_id: string
          mapping?: NonNullable<Json>
          net_sales: number
          org_id: string
          period_end: string
          period_start: string
          row_count: number
          source?: string
        }
        Update: {
          event_invoice_id?: string | null
          created_at?: string
          created_by?: string | null
          file_name?: string
          file_sha256?: string
          id?: string
          location_id?: string
          mapping?: NonNullable<Json>
          net_sales?: number
          org_id?: string
          period_end?: string
          period_start?: string
          row_count?: number
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_imports_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_imports_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_item_settings: {
        Row: {
          category: string
          item_key: string
          org_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          category: string
          item_key: string
          org_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          category?: string
          item_key?: string
          org_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sales_item_settings_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_lines: {
        Row: {
          category: string | null
          id: string
          import_id: string
          item_key: string
          item_name: string
          location_id: string
          matched_at: string | null
          menu_item_id: string | null
          net_sales: number
          org_id: string
          quantity: number
          sale_date: string
        }
        ComputedFields: never
        Insert: {
          category?: string | null
          id?: string
          import_id: string
          item_key: string
          item_name: string
          location_id: string
          matched_at?: string | null
          menu_item_id?: string | null
          net_sales: number
          org_id: string
          quantity: number
          sale_date: string
        }
        Update: {
          category?: string | null
          id?: string
          import_id?: string
          item_key?: string
          item_name?: string
          location_id?: string
          matched_at?: string | null
          menu_item_id?: string | null
          net_sales?: number
          org_id?: string
          quantity?: number
          sale_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_lines_import_id_fkey"
            columns: ["import_id"]
            isOneToOne: false
            referencedRelation: "sales_imports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_lines_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_lines_menu_item_id_fkey"
            columns: ["menu_item_id"]
            isOneToOne: false
            referencedRelation: "menu_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_lines_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      event_invoice_lines: {
        Row: {
          amount: number
          category: string
          description: string
          id: string
          invoice_id: string
          net_amount: number
          org_id: string
          per_person: boolean
          position: number
          quantity: number
          taxable: boolean
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          amount: number
          category?: string
          description: string
          id?: string
          invoice_id: string
          net_amount: number
          org_id: string
          per_person?: boolean
          position: number
          quantity: number
          taxable?: boolean
          unit_price: number
        }
        Update: {
          amount?: number
          category?: string
          description?: string
          id?: string
          invoice_id?: string
          net_amount?: number
          org_id?: string
          per_person?: boolean
          position?: number
          quantity?: number
          taxable?: boolean
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "event_invoice_lines_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_invoice_lines_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "event_invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      event_invoice_payments: {
        Row: {
          amount: number
          created_at: string
          created_by: string | null
          id: string
          invoice_id: string
          kind: string
          method: string
          org_id: string
          paid_on: string
          reference: string | null
          removed_at: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          created_by?: string | null
          id?: string
          invoice_id: string
          kind?: string
          method: string
          org_id: string
          paid_on: string
          reference?: string | null
          removed_at?: string | null
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string | null
          id?: string
          invoice_id?: string
          kind?: string
          method?: string
          org_id?: string
          paid_on?: string
          reference?: string | null
          removed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "event_invoice_payments_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_invoice_payments_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "event_invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      event_invoice_settings: {
        Row: {
          contact: string | null
          default_terms_days: number
          next_number: number
          org_id: string
          payment_note: string | null
          prefix: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          contact?: string | null
          default_terms_days?: number
          next_number?: number
          org_id: string
          payment_note?: string | null
          prefix?: string
          updated_at?: string
        }
        Update: {
          contact?: string | null
          default_terms_days?: number
          next_number?: number
          org_id?: string
          payment_note?: string | null
          prefix?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_invoice_settings_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      event_invoices: {
        Row: {
          billing_address: string | null
          created_at: string
          created_by: string | null
          customer_company: string | null
          customer_email: string | null
          customer_name: string
          customer_phone: string | null
          deleted_at: string | null
          discount_amount: number
          discount_kind: string | null
          discount_value: number | null
          due_date: string
          event_date: string
          event_name: string
          gratuity_amount: number
          gratuity_kind: string | null
          gratuity_value: number | null
          guest_count: number | null
          id: string
          invoice_number: string
          issue_date: string
          location_id: string
          notes: string | null
          org_id: string
          paid_at: string | null
          sent_at: string | null
          service_amount: number
          service_pct: number | null
          service_taxable: boolean
          status: string
          subtotal: number
          tax_amount: number
          tax_pct: number | null
          terms: string | null
          total: number
          updated_at: string
          void_reason: string | null
          voided_at: string | null
        }
        ComputedFields: never
        Insert: {
          billing_address?: string | null
          created_at?: string
          created_by?: string | null
          customer_company?: string | null
          customer_email?: string | null
          customer_name: string
          customer_phone?: string | null
          deleted_at?: string | null
          discount_amount?: number
          discount_kind?: string | null
          discount_value?: number | null
          due_date: string
          event_date: string
          event_name: string
          gratuity_amount?: number
          gratuity_kind?: string | null
          gratuity_value?: number | null
          guest_count?: number | null
          id?: string
          invoice_number: string
          issue_date: string
          location_id: string
          notes?: string | null
          org_id: string
          paid_at?: string | null
          sent_at?: string | null
          service_amount?: number
          service_pct?: number | null
          service_taxable?: boolean
          status?: string
          subtotal?: number
          tax_amount?: number
          tax_pct?: number | null
          terms?: string | null
          total?: number
          updated_at?: string
          void_reason?: string | null
          voided_at?: string | null
        }
        Update: {
          billing_address?: string | null
          created_at?: string
          created_by?: string | null
          customer_company?: string | null
          customer_email?: string | null
          customer_name?: string
          customer_phone?: string | null
          deleted_at?: string | null
          discount_amount?: number
          discount_kind?: string | null
          discount_value?: number | null
          due_date?: string
          event_date?: string
          event_name?: string
          gratuity_amount?: number
          gratuity_kind?: string | null
          gratuity_value?: number | null
          guest_count?: number | null
          id?: string
          invoice_number?: string
          issue_date?: string
          location_id?: string
          notes?: string | null
          org_id?: string
          paid_at?: string | null
          sent_at?: string | null
          service_amount?: number
          service_pct?: number | null
          service_taxable?: boolean
          status?: string
          subtotal?: number
          tax_amount?: number
          tax_pct?: number | null
          terms?: string | null
          total?: number
          updated_at?: string
          void_reason?: string | null
          voided_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "event_invoices_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_invoices_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
        ]
      }
      event_sales_changes: {
        Row: {
          changed_at: string
          id: number
          location_id: string
          org_id: string
          sale_date: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          id?: number
          location_id: string
          org_id: string
          sale_date: string
        }
        Update: {
          changed_at?: string
          id?: number
          location_id?: string
          org_id?: string
          sale_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_sales_changes_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_sales_changes_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_out: {
        Row: {
          base_qty: number
          created_at: string
          created_by: string | null
          deleted_at: string | null
          entered_value: number | null
          id: string
          ingredient_id: string
          location_id: string
          note: string | null
          org_id: string
          out_date: string
          pack_text: string | null
          quantity: number
          reason: string
          received: number | null
          unit: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          base_qty: number
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          entered_value?: number | null
          id?: string
          ingredient_id: string
          location_id: string
          note?: string | null
          org_id: string
          out_date: string
          pack_text?: string | null
          quantity: number
          reason?: string
          received?: number | null
          unit: string
          updated_at?: string
        }
        Update: {
          base_qty?: number
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          entered_value?: number | null
          id?: string
          ingredient_id?: string
          location_id?: string
          note?: string | null
          org_id?: string
          out_date?: string
          pack_text?: string | null
          quantity?: number
          reason?: string
          received?: number | null
          unit?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_out_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_out_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_out_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_events: {
        Row: {
          id: string
          received_at: string
          type: string
        }
        ComputedFields: never
        Insert: {
          id: string
          received_at?: string
          type: string
        }
        Update: {
          id?: string
          received_at?: string
          type?: string
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          cancel_at: string | null
          cancel_at_period_end: boolean
          created_at: string
          current_period_end: string | null
          last_payment_error: string | null
          org_id: string
          past_due_since: string | null
          plan_code: string
          quantity: number | null
          renewal_consent_at: string | null
          status: string
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          trial_ends_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cancel_at?: string | null
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          last_payment_error?: string | null
          org_id: string
          past_due_since?: string | null
          plan_code: string
          quantity?: number | null
          renewal_consent_at?: string | null
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          trial_ends_at?: string | null
          updated_at?: string
        }
        Update: {
          cancel_at?: string | null
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          last_payment_error?: string | null
          org_id?: string
          past_due_since?: string | null
          plan_code?: string
          quantity?: number | null
          renewal_consent_at?: string | null
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          trial_ends_at?: string | null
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
      supplier_claims: {
        Row: {
          amount: number
          created_at: string
          created_by: string | null
          credit_invoice_id: string | null
          credit_line_id: string | null
          credited_amount: number | null
          detail: string
          detection_key: string
          id: string
          invoice_id: string
          invoice_line_id: string | null
          kind: string
          note: string | null
          org_id: string
          quantity: number | null
          requested_at: string | null
          resolved_at: string | null
          status: string
          supplier_name: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          created_by?: string | null
          credit_invoice_id?: string | null
          credit_line_id?: string | null
          credited_amount?: number | null
          detail: string
          detection_key: string
          id?: string
          invoice_id: string
          invoice_line_id?: string | null
          kind: string
          note?: string | null
          org_id: string
          quantity?: number | null
          requested_at?: string | null
          resolved_at?: string | null
          status?: string
          supplier_name?: string | null
          updated_at?: string
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string | null
          credit_invoice_id?: string | null
          credit_line_id?: string | null
          credited_amount?: number | null
          detail?: string
          detection_key?: string
          id?: string
          invoice_id?: string
          invoice_line_id?: string | null
          kind?: string
          note?: string | null
          org_id?: string
          quantity?: number | null
          requested_at?: string | null
          resolved_at?: string | null
          status?: string
          supplier_name?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "supplier_claims_credit_invoice_id_fkey"
            columns: ["credit_invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_claims_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_claims_invoice_line_id_fkey"
            columns: ["invoice_line_id"]
            isOneToOne: false
            referencedRelation: "invoice_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_claims_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      supplier_items: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          ingredient_id: string
          item_key: string
          org_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          ingredient_id: string
          item_key: string
          org_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          ingredient_id?: string
          item_key?: string
          org_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "supplier_items_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_items_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      suppliers: {
        Row: {
          claims_email: string | null
          created_at: string
          id: string
          name: string
          name_key: string
          org_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          claims_email?: string | null
          created_at?: string
          id?: string
          name: string
          name_key: string
          org_id: string
          updated_at?: string
        }
        Update: {
          claims_email?: string | null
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
      trial_cards: {
        Row: {
          fingerprint: string
          first_used_at: string
          subscription_id: string | null
        }
        ComputedFields: never
        Insert: {
          fingerprint: string
          first_used_at?: string
          subscription_id?: string | null
        }
        Update: {
          fingerprint?: string
          first_used_at?: string
          subscription_id?: string | null
        }
        Relationships: []
      }
      weekly_recaps: {
        Row: {
          created_at: string
          data: NonNullable<Json>
          org_id: string
          week_start: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          data: NonNullable<Json>
          org_id: string
          week_start: string
        }
        Update: {
          created_at?: string
          data?: NonNullable<Json>
          org_id?: string
          week_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "weekly_recaps_org_id_fkey"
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
      ai_reserve: {
        Args: {
          p_feature: string
          p_invoice?: string
          p_org: string
          p_pages: number
        }
        Returns: number
      }
      ai_settle: {
        Args: {
          p_cost: number
          p_id: number
          p_input: number
          p_model: string
          p_output: number
        }
        Returns: undefined
      }
      approve_invoice: { Args: { p_invoice: string }; Returns: undefined }
      can_manage: { Args: { p_org: string }; Returns: boolean }
      can_purchase: { Args: { p_org: string }; Returns: boolean }
      create_organization: {
        Args: { p_location_name: string; p_name: string; p_timezone?: string }
        Returns: string
      }
      delete_menu_item: { Args: { p_item: string }; Returns: undefined }
      drop_pos_days: {
        Args: {
          p_from: string
          p_location: string
          p_org: string
          p_to: string
        }
        Returns: number
      }
      has_org_role: {
        Args: {
          p_org: string
          p_roles?: Database["public"]["Enums"]["member_role"][]
        }
        Returns: boolean
      }
      import_object_access: {
        Args: { p_for_upload: boolean; p_name: string }
        Returns: boolean
      }
      ingredient_price_history: {
        Args: { p_ingredient: string }
        Returns: {
          cost_per_base: string
          description: string
          invoice_date: string
          invoice_id: string
          quantity_unit: string
          supplier_name: string
          unit_price: string
        }[]
      }
      ingredient_prices_as_of: {
        Args: { p_date: string; p_org: string }
        Returns: {
          cost_per_base: string
          ingredient_id: string
          invoice_date: string
          invoice_id: string
          supplier_name: string
        }[]
      }
      invitation_preview: {
        Args: { p_token: string }
        Returns: {
          email: string
          org_name: string
          role: Database["public"]["Enums"]["member_role"]
          state: string
        }[]
      }
      invoice_object_access: {
        Args: { p_for_upload: boolean; p_name: string }
        Returns: boolean
      }
      match_sales_to_menu: { Args: { p_org: string }; Returns: number }
      my_org_access: {
        Args: Record<PropertyKey, never>
        Returns: {
          has_access: boolean
          org_id: string
        }[]
      }
      org_has_access: { Args: { p_org: string }; Returns: boolean }
      orgs_with_queued_work: {
        Args: Record<PropertyKey, never>
        Returns: {
          org_id: string
        }[]
      }
      price_changes_since: {
        Args: { p_org: string; p_since: string }
        Returns: {
          ingredient_id: string
          latest: string
          latest_date: string
          previous: string
          previous_date: string
          supplier_name: string
        }[]
      }
      record_app_error: {
        Args: {
          p_digest: string
          p_kind: string
          p_message: string
          p_route: string
          p_signature: string
        }
        Returns: boolean
      }
      reopen_invoice: { Args: { p_invoice: string }; Returns: undefined }
      replace_equipment_items: {
        Args: { p_equipment: string; p_items: Json; p_org: string }
        Returns: undefined
      }
      replace_equipment_usage: {
        Args: {
          p_equipment: string
          p_items: Json
          p_location: string
          p_note: string
          p_org: string
        }
        Returns: undefined
      }
      replace_pos_day: {
        Args: {
          p_day: string
          p_file_name: string
          p_location: string
          p_net: number
          p_org: string
          p_rows: Json
          p_sha: string
          p_source: string
        }
        Returns: string
      }
      sales_by_item: {
        Args: {
          p_from: string
          p_location?: string
          p_org: string
          p_to: string
          p_unmatched_only?: boolean
        }
        Returns: {
          item_key: string
          item_name: string
          menu_item_id: string
          net_sales: string
          quantity: string
          row_count: number
          sales_category: string
        }[]
      }
      sales_by_month: {
        Args: { p_from: string; p_org: string; p_to: string }
        Returns: {
          alcohol_sales: string
          food_sales: string
          line_count: number
          month: string
          not_sales: string
        }[]
      }
      save_menu_item: {
        Args: { p_header: Json; p_item: string; p_lines: Json; p_org: string }
        Returns: string
      }
      save_recipe: {
        Args: { p_header: Json; p_lines: Json; p_org: string; p_recipe: string }
        Returns: string
      }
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
      next_event_invoice_number: { Args: { p_org: string }; Returns: string }
      save_event_invoice_lines: { Args: { p_invoice: string; p_lines: Json }; Returns: number }
      post_event_sales: { Args: { p_invoice: string }; Returns: string }
      stock_out_valued: {
        Args: { p_from: string; p_org: string; p_to: string }
        Returns: {
          base_qty: string
          category: string
          created_at: string
          id: string
          ingredient_id: string
          ingredient_name: string
          location_id: string
          not_food: boolean
          note: string
          out_date: string
          pack_text: string
          price_date: string
          quantity: string
          reason: string
          received: string
          unit: string
          updated_at: string
          value: string
          value_source: string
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
  graphql_public: {
    Enums: {},
  },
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
