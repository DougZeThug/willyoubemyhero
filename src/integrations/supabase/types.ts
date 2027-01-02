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
      account_identities: {
        Row: {
          created_at: string
          guest_id: string | null
          participant_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          guest_id?: string | null
          participant_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          guest_id?: string | null
          participant_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_identities_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      admin_accounts: {
        Row: {
          created_at: string
          note: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          note?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          note?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      admin_grants: {
        Row: {
          created_at: string
          event_participant_id: string | null
          grant_key: string
          kind: string
          participant_id: string
          result: Json | null
          secret_card_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_participant_id?: string | null
          grant_key: string
          kind: string
          participant_id: string
          result?: Json | null
          secret_card_id?: string | null
        }
        Update: {
          created_at?: string
          event_participant_id?: string | null
          grant_key?: string
          kind?: string
          participant_id?: string
          result?: Json | null
          secret_card_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "admin_grants_event_participant_id_fkey"
            columns: ["event_participant_id"]
            isOneToOne: false
            referencedRelation: "event_participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "admin_grants_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          entity_id: string | null
          entity_type: string | null
          event_id: string | null
          id: string
          new_value: Json | null
          performed_at: string
          performed_by: string | null
          previous_value: Json | null
        }
        ComputedFields: never
        Insert: {
          action: string
          entity_id?: string | null
          entity_type?: string | null
          event_id?: string | null
          id?: string
          new_value?: Json | null
          performed_at?: string
          performed_by?: string | null
          previous_value?: Json | null
        }
        Update: {
          action?: string
          entity_id?: string | null
          entity_type?: string | null
          event_id?: string | null
          id?: string
          new_value?: Json | null
          performed_at?: string
          performed_by?: string | null
          previous_value?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_logs_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
        ]
      }
      auth_attempts: {
        Row: {
          attempt_count: number
          key: string
          kind: string
          window_started_at: string
        }
        ComputedFields: never
        Insert: {
          attempt_count?: number
          key: string
          kind: string
          window_started_at?: string
        }
        Update: {
          attempt_count?: number
          key?: string
          kind?: string
          window_started_at?: string
        }
        Relationships: []
      }
      award_votes: {
        Row: {
          category: string
          created_at: string
          event_id: string
          id: string
          target_participant_id: string
          updated_at: string
          voter_participant_id: string
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          event_id: string
          id?: string
          target_participant_id: string
          updated_at?: string
          voter_participant_id: string
        }
        Update: {
          category?: string
          created_at?: string
          event_id?: string
          id?: string
          target_participant_id?: string
          updated_at?: string
          voter_participant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "award_votes_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "award_votes_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "award_votes_target_participant_id_fkey"
            columns: ["target_participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "award_votes_voter_participant_id_fkey"
            columns: ["voter_participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      awards: {
        Row: {
          award_name: string
          award_type: string | null
          created_at: string
          description: string | null
          event_id: string
          id: string
          participant_id: string | null
        }
        ComputedFields: never
        Insert: {
          award_name: string
          award_type?: string | null
          created_at?: string
          description?: string | null
          event_id: string
          id?: string
          participant_id?: string | null
        }
        Update: {
          award_name?: string
          award_type?: string | null
          created_at?: string
          description?: string | null
          event_id?: string
          id?: string
          participant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "awards_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "awards_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "awards_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      card_adoptions: {
        Row: {
          adopted_on: string
          event_participant_id: string
          participant_id: string
        }
        ComputedFields: never
        Insert: {
          adopted_on?: string
          event_participant_id: string
          participant_id: string
        }
        Update: {
          adopted_on?: string
          event_participant_id?: string
          participant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_adoptions_event_participant_id_fkey"
            columns: ["event_participant_id"]
            isOneToOne: false
            referencedRelation: "event_participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_adoptions_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      card_comments: {
        Row: {
          body: string
          created_at: string
          event_participant_id: string
          guest_key: string | null
          guest_name: string | null
          id: string
          participant_id: string | null
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          event_participant_id: string
          guest_key?: string | null
          guest_name?: string | null
          id?: string
          participant_id?: string | null
        }
        Update: {
          body?: string
          created_at?: string
          event_participant_id?: string
          guest_key?: string | null
          guest_name?: string | null
          id?: string
          participant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "card_comments_event_participant_id_fkey"
            columns: ["event_participant_id"]
            isOneToOne: false
            referencedRelation: "event_participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_comments_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      card_copies: {
        Row: {
          acquired_at: string
          acquired_on: string | null
          created_at: string
          edition: string
          edition_asserted_by: string
          event_participant_id: string
          id: string
          participant_id: string
          source: string
        }
        ComputedFields: never
        Insert: {
          acquired_at?: string
          acquired_on?: string | null
          created_at?: string
          edition?: string
          edition_asserted_by?: string
          event_participant_id: string
          id?: string
          participant_id: string
          source?: string
        }
        Update: {
          acquired_at?: string
          acquired_on?: string | null
          created_at?: string
          edition?: string
          edition_asserted_by?: string
          event_participant_id?: string
          id?: string
          participant_id?: string
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_copies_event_participant_id_fkey"
            columns: ["event_participant_id"]
            isOneToOne: false
            referencedRelation: "event_participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_copies_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      card_launch: {
        Row: {
          back_event_id: string | null
          back_path: string | null
          back_path_medium: string | null
          back_path_thumb: string | null
          goes_live_at: string | null
          id: boolean
        }
        ComputedFields: never
        Insert: {
          back_event_id?: string | null
          back_path?: string | null
          back_path_medium?: string | null
          back_path_thumb?: string | null
          goes_live_at?: string | null
          id?: boolean
        }
        Update: {
          back_event_id?: string | null
          back_path?: string | null
          back_path_medium?: string | null
          back_path_thumb?: string | null
          goes_live_at?: string | null
          id?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "card_launch_back_event_id_fkey"
            columns: ["back_event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_launch_back_event_id_fkey"
            columns: ["back_event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
        ]
      }
      card_mints: {
        Row: {
          created_at: string
          event_participant_id: string
          minted_on: string
          participant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_participant_id: string
          minted_on: string
          participant_id: string
        }
        Update: {
          created_at?: string
          event_participant_id?: string
          minted_on?: string
          participant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_mints_event_participant_id_fkey"
            columns: ["event_participant_id"]
            isOneToOne: false
            referencedRelation: "event_participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_mints_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      card_prompt_runs: {
        Row: {
          created_at: string
          event_id: string | null
          event_participant_id: string | null
          generated_prompt: string
          id: string
          input_snapshot: NonNullable<Json>
          kind: string
          parent_prompt_id: string | null
          revision_instruction: string | null
          subject_name: string
          template_id: string | null
          template_name_snapshot: string
          template_slug: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_id?: string | null
          event_participant_id?: string | null
          generated_prompt: string
          id?: string
          input_snapshot?: NonNullable<Json>
          kind: string
          parent_prompt_id?: string | null
          revision_instruction?: string | null
          subject_name: string
          template_id?: string | null
          template_name_snapshot: string
          template_slug: string
        }
        Update: {
          created_at?: string
          event_id?: string | null
          event_participant_id?: string | null
          generated_prompt?: string
          id?: string
          input_snapshot?: NonNullable<Json>
          kind?: string
          parent_prompt_id?: string | null
          revision_instruction?: string | null
          subject_name?: string
          template_id?: string | null
          template_name_snapshot?: string
          template_slug?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_prompt_runs_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_prompt_runs_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_prompt_runs_event_participant_id_fkey"
            columns: ["event_participant_id"]
            isOneToOne: false
            referencedRelation: "event_participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_prompt_runs_parent_prompt_id_fkey"
            columns: ["parent_prompt_id"]
            isOneToOne: false
            referencedRelation: "card_prompt_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_prompt_runs_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "card_prompt_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      card_prompt_templates: {
        Row: {
          active: boolean
          created_at: string
          id: string
          master_prompt: string
          name: string
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          master_prompt: string
          name: string
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          master_prompt?: string
          name?: string
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      card_pulls: {
        Row: {
          edition: string
          event_participant_id: string
          first_pulled_at: string
          last_pulled_at: string
          participant_id: string
          pull_count: number
        }
        ComputedFields: never
        Insert: {
          edition?: string
          event_participant_id: string
          first_pulled_at?: string
          last_pulled_at?: string
          participant_id: string
          pull_count?: number
        }
        Update: {
          edition?: string
          event_participant_id?: string
          first_pulled_at?: string
          last_pulled_at?: string
          participant_id?: string
          pull_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "card_pulls_event_participant_id_fkey"
            columns: ["event_participant_id"]
            isOneToOne: false
            referencedRelation: "event_participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_pulls_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      card_reactions: {
        Row: {
          created_at: string
          emoji: string
          event_participant_id: string
          guest_key: string | null
          guest_name: string | null
          id: string
          participant_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          emoji: string
          event_participant_id: string
          guest_key?: string | null
          guest_name?: string | null
          id?: string
          participant_id?: string | null
        }
        Update: {
          created_at?: string
          emoji?: string
          event_participant_id?: string
          guest_key?: string | null
          guest_name?: string | null
          id?: string
          participant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "card_reactions_event_participant_id_fkey"
            columns: ["event_participant_id"]
            isOneToOne: false
            referencedRelation: "event_participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_reactions_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      card_restore_requests: {
        Row: {
          event_participant_id: string
          participant_id: string
          requested_at: string
        }
        ComputedFields: never
        Insert: {
          event_participant_id: string
          participant_id: string
          requested_at?: string
        }
        Update: {
          event_participant_id?: string
          participant_id?: string
          requested_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_restore_requests_event_participant_id_fkey"
            columns: ["event_participant_id"]
            isOneToOne: false
            referencedRelation: "event_participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_restore_requests_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      claimed_guests: {
        Row: {
          claimed_at: string
          guest_id: string
          participant_id: string
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string
          guest_id: string
          participant_id: string
        }
        Update: {
          claimed_at?: string
          guest_id?: string
          participant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "claimed_guests_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      collection_trophies: {
        Row: {
          collection_id: string
          completed_on: string
          created_at: string
          event_id: string | null
          participant_id: string
          size_at_completion: number
          via: string
        }
        ComputedFields: never
        Insert: {
          collection_id: string
          completed_on: string
          created_at?: string
          event_id?: string | null
          participant_id: string
          size_at_completion: number
          via: string
        }
        Update: {
          collection_id?: string
          completed_on?: string
          created_at?: string
          event_id?: string | null
          participant_id?: string
          size_at_completion?: number
          via?: string
        }
        Relationships: [
          {
            foreignKeyName: "collection_trophies_collection_id_fkey"
            columns: ["collection_id"]
            isOneToOne: false
            referencedRelation: "secret_collections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_trophies_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_trophies_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_trophies_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      draft_selections: {
        Row: {
          created_by: string | null
          draft_position: number
          event_id: string
          id: string
          participant_id: string
          selected_at: string
          selection_order: number
        }
        ComputedFields: never
        Insert: {
          created_by?: string | null
          draft_position: number
          event_id: string
          id?: string
          participant_id: string
          selected_at?: string
          selection_order: number
        }
        Update: {
          created_by?: string | null
          draft_position?: number
          event_id?: string
          id?: string
          participant_id?: string
          selected_at?: string
          selection_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "draft_selections_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "draft_selections_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "draft_selections_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      dust_ledger: {
        Row: {
          created_at: string
          delta: number
          detail: Json | null
          id: number
          participant_id: string
          reason: string
          ref: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          delta: number
          detail?: Json | null
          id?: never
          participant_id: string
          reason: string
          ref?: string | null
        }
        Update: {
          created_at?: string
          delta?: number
          detail?: Json | null
          id?: never
          participant_id?: string
          reason?: string
          ref?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "dust_ledger_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      event_archive_snapshots: {
        Row: {
          created_at: string
          event_id: string
          event_name: string
          event_year: number | null
          id: string
          slug: string
          snapshot: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_id: string
          event_name: string
          event_year?: number | null
          id?: string
          slug: string
          snapshot: NonNullable<Json>
        }
        Update: {
          created_at?: string
          event_id?: string
          event_name?: string
          event_year?: number | null
          id?: string
          slug?: string
          snapshot?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "event_archive_snapshots_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_archive_snapshots_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
        ]
      }
      event_participants: {
        Row: {
          bib_number: number | null
          card_back_path: string | null
          card_back_path_medium: string | null
          card_back_path_thumb: string | null
          card_path: string | null
          card_path_medium: string | null
          card_path_thumb: string | null
          card_rarity: string | null
          created_at: string
          draft_choice_priority: number | null
          event_id: string
          id: string
          on_clock_since: string | null
          participant_id: string
          participation_status: string
          photo_path: string | null
          photo_path_medium: string | null
          photo_path_thumb: string | null
          running_order: number
          selected_draft_position: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bib_number?: number | null
          card_back_path?: string | null
          card_back_path_medium?: string | null
          card_back_path_thumb?: string | null
          card_path?: string | null
          card_path_medium?: string | null
          card_path_thumb?: string | null
          card_rarity?: string | null
          created_at?: string
          draft_choice_priority?: number | null
          event_id: string
          id?: string
          on_clock_since?: string | null
          participant_id: string
          participation_status?: string
          photo_path?: string | null
          photo_path_medium?: string | null
          photo_path_thumb?: string | null
          running_order?: number
          selected_draft_position?: number | null
          updated_at?: string
        }
        Update: {
          bib_number?: number | null
          card_back_path?: string | null
          card_back_path_medium?: string | null
          card_back_path_thumb?: string | null
          card_path?: string | null
          card_path_medium?: string | null
          card_path_thumb?: string | null
          card_rarity?: string | null
          created_at?: string
          draft_choice_priority?: number | null
          event_id?: string
          id?: string
          on_clock_since?: string | null
          participant_id?: string
          participation_status?: string
          photo_path?: string | null
          photo_path_medium?: string | null
          photo_path_thumb?: string | null
          running_order?: number
          selected_draft_position?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_participants_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_participants_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_participants_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      event_secrets: {
        Row: {
          created_at: string
          event_id: string
          pin_hash: string
          pin_salt: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_id: string
          pin_hash: string
          pin_salt: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          event_id?: string
          pin_hash?: string
          pin_salt?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_secrets_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: true
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_secrets_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: true
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
        ]
      }
      events: {
        Row: {
          active: boolean
          awards_locked: boolean
          card_back_path: string | null
          card_back_path_medium: string | null
          card_back_path_thumb: string | null
          created_at: string
          draft_locked: boolean
          draft_size: number
          dust_enabled: boolean
          event_date: string | null
          id: string
          location: string | null
          name: string
          nav_hidden: string[]
          results_locked: boolean
          running_order_locked: boolean
          splits_enabled: boolean
          status: string
          timing_mode: string
          updated_at: string
          year: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          awards_locked?: boolean
          card_back_path?: string | null
          card_back_path_medium?: string | null
          card_back_path_thumb?: string | null
          created_at?: string
          draft_locked?: boolean
          draft_size?: number
          dust_enabled?: boolean
          event_date?: string | null
          id?: string
          location?: string | null
          name: string
          nav_hidden?: string[]
          results_locked?: boolean
          running_order_locked?: boolean
          splits_enabled?: boolean
          status?: string
          timing_mode?: string
          updated_at?: string
          year: number
        }
        Update: {
          active?: boolean
          awards_locked?: boolean
          card_back_path?: string | null
          card_back_path_medium?: string | null
          card_back_path_thumb?: string | null
          created_at?: string
          draft_locked?: boolean
          draft_size?: number
          dust_enabled?: boolean
          event_date?: string | null
          id?: string
          location?: string | null
          name?: string
          nav_hidden?: string[]
          results_locked?: boolean
          running_order_locked?: boolean
          splits_enabled?: boolean
          status?: string
          timing_mode?: string
          updated_at?: string
          year?: number
        }
        Relationships: []
      }
      launch_films: {
        Row: {
          art_path: string
          goes_live_at: string
        }
        ComputedFields: never
        Insert: {
          art_path: string
          goes_live_at: string
        }
        Update: {
          art_path?: string
          goes_live_at?: string
        }
        Relationships: []
      }
      market_listings: {
        Row: {
          buyer_id: string | null
          card_copy_id: string | null
          created_at: string
          event_id: string | null
          id: string
          kind: string
          listed_edition: string | null
          listed_edition_asserted_by: string | null
          listed_event_participant_id: string | null
          listed_secret_card_id: string | null
          listed_tier: string | null
          price: number
          resolved_at: string | null
          secret_pull_id: string | null
          seller_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          buyer_id?: string | null
          card_copy_id?: string | null
          created_at?: string
          event_id?: string | null
          id?: string
          kind: string
          listed_edition?: string | null
          listed_edition_asserted_by?: string | null
          listed_event_participant_id?: string | null
          listed_secret_card_id?: string | null
          listed_tier?: string | null
          price: number
          resolved_at?: string | null
          secret_pull_id?: string | null
          seller_id: string
          status?: string
        }
        Update: {
          buyer_id?: string | null
          card_copy_id?: string | null
          created_at?: string
          event_id?: string | null
          id?: string
          kind?: string
          listed_edition?: string | null
          listed_edition_asserted_by?: string | null
          listed_event_participant_id?: string | null
          listed_secret_card_id?: string | null
          listed_tier?: string | null
          price?: number
          resolved_at?: string | null
          secret_pull_id?: string | null
          seller_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "market_listings_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "market_listings_card_copy_id_fkey"
            columns: ["card_copy_id"]
            isOneToOne: false
            referencedRelation: "card_copies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "market_listings_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "market_listings_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "market_listings_secret_pull_id_fkey"
            columns: ["secret_pull_id"]
            isOneToOne: false
            referencedRelation: "secret_card_pulls"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "market_listings_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      member_codes: {
        Row: {
          claim_count: number
          claimed_at: string | null
          code_hash: string
          code_salt: string
          created_at: string
          last_claimed_at: string | null
          participant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          claim_count?: number
          claimed_at?: string | null
          code_hash: string
          code_salt: string
          created_at?: string
          last_claimed_at?: string | null
          participant_id: string
          updated_at?: string
        }
        Update: {
          claim_count?: number
          claimed_at?: string | null
          code_hash?: string
          code_salt?: string
          created_at?: string
          last_claimed_at?: string | null
          participant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "member_codes_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: true
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      pack_opens: {
        Row: {
          card_count: number
          cards: Json | null
          created_at: string
          event_id: string | null
          guest_id: string | null
          late_pull_ids: string[]
          opened_on: string
          participant_id: string | null
        }
        ComputedFields: never
        Insert: {
          card_count?: number
          cards?: Json | null
          created_at?: string
          event_id?: string | null
          guest_id?: string | null
          late_pull_ids?: string[]
          opened_on: string
          participant_id?: string | null
        }
        Update: {
          card_count?: number
          cards?: Json | null
          created_at?: string
          event_id?: string | null
          guest_id?: string | null
          late_pull_ids?: string[]
          opened_on?: string
          participant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pack_opens_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pack_opens_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pack_opens_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      participants: {
        Row: {
          active: boolean
          bio: string | null
          created_at: string
          fantasy_team_name: string | null
          id: string
          is_collector: boolean
          name: string
          nickname: string | null
          profile_image_url: string | null
          team_logo_url: string | null
          trash_talk_quote: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          bio?: string | null
          created_at?: string
          fantasy_team_name?: string | null
          id?: string
          is_collector?: boolean
          name: string
          nickname?: string | null
          profile_image_url?: string | null
          team_logo_url?: string | null
          trash_talk_quote?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          bio?: string | null
          created_at?: string
          fantasy_team_name?: string | null
          id?: string
          is_collector?: boolean
          name?: string
          nickname?: string | null
          profile_image_url?: string | null
          team_logo_url?: string | null
          trash_talk_quote?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      party_guests: {
        Row: {
          arrived_at: string
          by_hand: boolean
          collection: string
          guest_id: string | null
          id: string
          participant_id: string | null
        }
        ComputedFields: never
        Insert: {
          arrived_at?: string
          by_hand?: boolean
          collection: string
          guest_id?: string | null
          id?: string
          participant_id?: string | null
        }
        Update: {
          arrived_at?: string
          by_hand?: boolean
          collection?: string
          guest_id?: string | null
          id?: string
          participant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "party_guests_collection_fkey"
            columns: ["collection"]
            isOneToOne: false
            referencedRelation: "party_sets"
            referencedColumns: ["collection"]
          },
          {
            foreignKeyName: "party_guests_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      party_sets: {
        Row: {
          closes_at: string
          code: string
          collection: string
        }
        ComputedFields: never
        Insert: {
          closes_at: string
          code: string
          collection: string
        }
        Update: {
          closes_at?: string
          code?: string
          collection?: string
        }
        Relationships: [
          {
            foreignKeyName: "party_sets_collection_fkey"
            columns: ["collection"]
            isOneToOne: true
            referencedRelation: "secret_collections"
            referencedColumns: ["id"]
          },
        ]
      }
      penalties: {
        Row: {
          client_key: string | null
          created_at: string
          created_by: string | null
          id: string
          notes: string | null
          penalty_ms: number
          reason: string | null
          run_id: string
          station_id: string | null
        }
        ComputedFields: never
        Insert: {
          client_key?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          penalty_ms: number
          reason?: string | null
          run_id: string
          station_id?: string | null
        }
        Update: {
          client_key?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          penalty_ms?: number
          reason?: string | null
          run_id?: string
          station_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "penalties_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "penalties_station_id_fkey"
            columns: ["station_id"]
            isOneToOne: false
            referencedRelation: "stations"
            referencedColumns: ["id"]
          },
        ]
      }
      running_order_randomizations: {
        Row: {
          event_id: string
          id: string
          previous_order: Json | null
          randomization_seed: string | null
          randomized_at: string
          randomized_by: string | null
          randomized_scope: string | null
          resulting_order: Json | null
        }
        ComputedFields: never
        Insert: {
          event_id: string
          id?: string
          previous_order?: Json | null
          randomization_seed?: string | null
          randomized_at?: string
          randomized_by?: string | null
          randomized_scope?: string | null
          resulting_order?: Json | null
        }
        Update: {
          event_id?: string
          id?: string
          previous_order?: Json | null
          randomization_seed?: string | null
          randomized_at?: string
          randomized_by?: string | null
          randomized_scope?: string | null
          resulting_order?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "running_order_randomizations_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "running_order_randomizations_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
        ]
      }
      runs: {
        Row: {
          attempt_number: number
          client_key: string | null
          created_at: string
          event_id: string
          finished_at: string | null
          id: string
          is_official: boolean
          notes: string | null
          official_time_ms: number | null
          participant_id: string
          paused_duration_ms: number
          penalty_ms: number
          raw_time_ms: number | null
          started_at: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempt_number?: number
          client_key?: string | null
          created_at?: string
          event_id: string
          finished_at?: string | null
          id?: string
          is_official?: boolean
          notes?: string | null
          official_time_ms?: never
          participant_id: string
          paused_duration_ms?: number
          penalty_ms?: number
          raw_time_ms?: number | null
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          attempt_number?: number
          client_key?: string | null
          created_at?: string
          event_id?: string
          finished_at?: string | null
          id?: string
          is_official?: boolean
          notes?: string | null
          official_time_ms?: never
          participant_id?: string
          paused_duration_ms?: number
          penalty_ms?: number
          raw_time_ms?: number | null
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "runs_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "runs_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "runs_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      secret_card_pulls: {
        Row: {
          acquired_at: string
          created_at: string
          event_id: string | null
          granted: boolean
          guest_id: string | null
          id: string
          is_duplicate: boolean
          participant_id: string | null
          pulled_on: string
          secret_card_id: string
          tier: string
        }
        ComputedFields: never
        Insert: {
          acquired_at?: string
          created_at?: string
          event_id?: string | null
          granted?: boolean
          guest_id?: string | null
          id?: string
          is_duplicate?: boolean
          participant_id?: string | null
          pulled_on: string
          secret_card_id: string
          tier?: string
        }
        Update: {
          acquired_at?: string
          created_at?: string
          event_id?: string | null
          granted?: boolean
          guest_id?: string | null
          id?: string
          is_duplicate?: boolean
          participant_id?: string | null
          pulled_on?: string
          secret_card_id?: string
          tier?: string
        }
        Relationships: [
          {
            foreignKeyName: "secret_card_pulls_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "secret_card_pulls_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "secret_card_pulls_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "secret_card_pulls_secret_card_id_fkey"
            columns: ["secret_card_id"]
            isOneToOne: false
            referencedRelation: "secret_cards"
            referencedColumns: ["id"]
          },
        ]
      }
      secret_cards: {
        Row: {
          active: boolean
          aliases: string[]
          art_path: string | null
          back_path: string | null
          border_fx: string
          card_text: string | null
          collection: string | null
          created_at: string
          flavour: string | null
          foil: string
          goes_live_at: string | null
          id: string
          name: string
          people: string[]
          updated_at: string
          weight: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          aliases?: string[]
          art_path?: string | null
          back_path?: string | null
          border_fx?: string
          card_text?: string | null
          collection?: string | null
          created_at?: string
          flavour?: string | null
          foil?: string
          goes_live_at?: string | null
          id?: string
          name: string
          people?: string[]
          updated_at?: string
          weight?: number
        }
        Update: {
          active?: boolean
          aliases?: string[]
          art_path?: string | null
          back_path?: string | null
          border_fx?: string
          card_text?: string | null
          collection?: string | null
          created_at?: string
          flavour?: string | null
          foil?: string
          goes_live_at?: string | null
          id?: string
          name?: string
          people?: string[]
          updated_at?: string
          weight?: number
        }
        Relationships: []
      }
      secret_collections: {
        Row: {
          accent: string | null
          active: boolean
          created_at: string
          id: string
          label: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          accent?: string | null
          active?: boolean
          created_at?: string
          id: string
          label: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          accent?: string | null
          active?: boolean
          created_at?: string
          id?: string
          label?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      special_packs: {
        Row: {
          card_count: number
          day: string
          line: string | null
          line_for_others: string | null
          promised_count: number
          promised_set: string | null
          sets: string[]
          title: string | null
        }
        ComputedFields: never
        Insert: {
          card_count?: number
          day: string
          line?: string | null
          line_for_others?: string | null
          promised_count?: number
          promised_set?: string | null
          sets?: string[]
          title?: string | null
        }
        Update: {
          card_count?: number
          day?: string
          line?: string | null
          line_for_others?: string | null
          promised_count?: number
          promised_set?: string | null
          sets?: string[]
          title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "special_packs_promised_set_fkey"
            columns: ["promised_set"]
            isOneToOne: false
            referencedRelation: "secret_collections"
            referencedColumns: ["id"]
          },
        ]
      }
      splits: {
        Row: {
          client_key: string | null
          corrected: boolean
          correction_reason: string | null
          created_at: string
          cumulative_time_ms: number
          entry_method: string
          id: string
          recorded_at: string
          recorded_by: string | null
          run_id: string
          segment_time_ms: number | null
          station_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_key?: string | null
          corrected?: boolean
          correction_reason?: string | null
          created_at?: string
          cumulative_time_ms: number
          entry_method?: string
          id?: string
          recorded_at?: string
          recorded_by?: string | null
          run_id: string
          segment_time_ms?: number | null
          station_id: string
          updated_at?: string
        }
        Update: {
          client_key?: string | null
          corrected?: boolean
          correction_reason?: string | null
          created_at?: string
          cumulative_time_ms?: number
          entry_method?: string
          id?: string
          recorded_at?: string
          recorded_by?: string | null
          run_id?: string
          segment_time_ms?: number | null
          station_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "splits_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "splits_station_id_fkey"
            columns: ["station_id"]
            isOneToOne: false
            referencedRelation: "stations"
            referencedColumns: ["id"]
          },
        ]
      }
      stations: {
        Row: {
          active: boolean
          attempts_allowed: number
          created_at: string
          description: string | null
          event_id: string
          icon: string | null
          id: string
          name: string
          penalty_amount_ms: number
          penalty_rule: string | null
          short_name: string | null
          split_enabled: boolean
          station_order: number
          station_type: string
          success_required: boolean
          tiebreaker_station: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          attempts_allowed?: number
          created_at?: string
          description?: string | null
          event_id: string
          icon?: string | null
          id?: string
          name: string
          penalty_amount_ms?: number
          penalty_rule?: string | null
          short_name?: string | null
          split_enabled?: boolean
          station_order?: number
          station_type?: string
          success_required?: boolean
          tiebreaker_station?: boolean
          updated_at?: string
        }
        Update: {
          active?: boolean
          attempts_allowed?: number
          created_at?: string
          description?: string | null
          event_id?: string
          icon?: string | null
          id?: string
          name?: string
          penalty_amount_ms?: number
          penalty_rule?: string | null
          short_name?: string | null
          split_enabled?: boolean
          station_order?: number
          station_type?: string
          success_required?: boolean
          tiebreaker_station?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "stations_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stations_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
        ]
      }
      streak_milestone_claims: {
        Row: {
          claimed_on: string
          created_at: string
          event_id: string | null
          guest_id: string | null
          id: string
          milestone: number
          participant_id: string | null
          reward_kind: string
          reward_ref: string | null
          reward_tier: string | null
          streak_started_on: string
        }
        ComputedFields: never
        Insert: {
          claimed_on: string
          created_at?: string
          event_id?: string | null
          guest_id?: string | null
          id?: string
          milestone: number
          participant_id?: string | null
          reward_kind?: string
          reward_ref?: string | null
          reward_tier?: string | null
          streak_started_on: string
        }
        Update: {
          claimed_on?: string
          created_at?: string
          event_id?: string | null
          guest_id?: string | null
          id?: string
          milestone?: number
          participant_id?: string | null
          reward_kind?: string
          reward_ref?: string | null
          reward_tier?: string | null
          streak_started_on?: string
        }
        Relationships: [
          {
            foreignKeyName: "streak_milestone_claims_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "streak_milestone_claims_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "streak_milestone_claims_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      trade_offer_items: {
        Row: {
          card_copy_id: string | null
          giver_side: string
          id: string
          kind: string
          offer_id: string
          secret_pull_id: string | null
        }
        ComputedFields: never
        Insert: {
          card_copy_id?: string | null
          giver_side: string
          id?: string
          kind: string
          offer_id: string
          secret_pull_id?: string | null
        }
        Update: {
          card_copy_id?: string | null
          giver_side?: string
          id?: string
          kind?: string
          offer_id?: string
          secret_pull_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "trade_offer_items_card_copy_id_fkey"
            columns: ["card_copy_id"]
            isOneToOne: false
            referencedRelation: "card_copies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trade_offer_items_offer_id_fkey"
            columns: ["offer_id"]
            isOneToOne: false
            referencedRelation: "trade_offers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trade_offer_items_secret_pull_id_fkey"
            columns: ["secret_pull_id"]
            isOneToOne: false
            referencedRelation: "secret_card_pulls"
            referencedColumns: ["id"]
          },
        ]
      }
      trade_offers: {
        Row: {
          created_at: string
          event_id: string | null
          id: string
          proposer_id: string
          recipient_id: string
          resolved_at: string | null
          staked_count: number | null
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_id?: string | null
          id?: string
          proposer_id: string
          recipient_id: string
          resolved_at?: string | null
          staked_count?: number | null
          status?: string
        }
        Update: {
          created_at?: string
          event_id?: string | null
          id?: string
          proposer_id?: string
          recipient_id?: string
          resolved_at?: string | null
          staked_count?: number | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "trade_offers_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trade_offers_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trade_offers_proposer_id_fkey"
            columns: ["proposer_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trade_offers_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
      trades: {
        Row: {
          event_id: string | null
          executed_at: string
          id: string
          offer_id: string | null
          proposer_gave: NonNullable<Json>
          proposer_id: string
          recipient_gave: NonNullable<Json>
          recipient_id: string
        }
        ComputedFields: never
        Insert: {
          event_id?: string | null
          executed_at?: string
          id?: string
          offer_id?: string | null
          proposer_gave?: NonNullable<Json>
          proposer_id: string
          recipient_gave?: NonNullable<Json>
          recipient_id: string
        }
        Update: {
          event_id?: string | null
          executed_at?: string
          id?: string
          offer_id?: string | null
          proposer_gave?: NonNullable<Json>
          proposer_id?: string
          recipient_gave?: NonNullable<Json>
          recipient_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "trades_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trades_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trades_offer_id_fkey"
            columns: ["offer_id"]
            isOneToOne: false
            referencedRelation: "trade_offers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trades_proposer_id_fkey"
            columns: ["proposer_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trades_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      events_public: {
        Row: {
          active: boolean | null
          awards_locked: boolean | null
          created_at: string | null
          draft_locked: boolean | null
          draft_size: number | null
          dust_enabled: boolean | null
          event_date: string | null
          id: string | null
          location: string | null
          name: string | null
          nav_hidden: string[] | null
          results_locked: boolean | null
          running_order_locked: boolean | null
          splits_enabled: boolean | null
          status: string | null
          timing_mode: string | null
          updated_at: string | null
          year: number | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean | null
          awards_locked?: boolean | null
          created_at?: string | null
          draft_locked?: boolean | null
          draft_size?: number | null
          dust_enabled?: boolean | null
          event_date?: string | null
          id?: string | null
          location?: string | null
          name?: string | null
          nav_hidden?: string[] | null
          results_locked?: boolean | null
          running_order_locked?: boolean | null
          splits_enabled?: boolean | null
          status?: string | null
          timing_mode?: string | null
          updated_at?: string | null
          year?: number | null
        }
        Update: {
          active?: boolean | null
          awards_locked?: boolean | null
          created_at?: string | null
          draft_locked?: boolean | null
          draft_size?: number | null
          dust_enabled?: boolean | null
          event_date?: string | null
          id?: string | null
          location?: string | null
          name?: string | null
          nav_hidden?: string[] | null
          results_locked?: boolean | null
          running_order_locked?: boolean | null
          splits_enabled?: boolean | null
          status?: string | null
          timing_mode?: string | null
          updated_at?: string | null
          year?: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      accept_trade_offer: {
        Args: { _offer_id: string; _recipient_id: string }
        Returns: Json
      }
      add_party_guest: {
        Args: {
          _by_hand: boolean
          _collection: string
          _guest_id: string
          _participant_id: string
        }
        Returns: Json
      }
      adopt_card_copies: {
        Args: {
          _editions?: string[]
          _event_participant_ids: string[]
          _participant_id: string
        }
        Returns: number
      }
      attach_device_to_player: {
        Args: { _guest_id: string; _participant_id: string }
        Returns: Json
      }
      award_collection_trophy: {
        Args: {
          _collection: string
          _event_id: string
          _participant_id: string
          _via: string
        }
        Returns: Json
      }
      backfill_collection_trophies: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      bind_account_to_player: {
        Args: { _guest_id?: string; _participant_id: string; _user_id: string }
        Returns: Json
      }
      buy_bonus_secret_pull: {
        Args: {
          _event_id: string
          _participant_id: string
          _request_id: string
        }
        Returns: Json
      }
      buy_market_listing: {
        Args: {
          _listing_id: string
          _participant_id: string
          _request_id: string
        }
        Returns: Json
      }
      cancel_market_listing: {
        Args: { _listing_id: string; _participant_id: string }
        Returns: Json
      }
      card_edition_rank: { Args: { _edition: string }; Returns: number }
      card_is_out: { Args: { _goes_live_at: string }; Returns: boolean }
      cast_award_vote: {
        Args: {
          _category: string
          _event_id: string
          _target_participant_id: string
          _voter_participant_id: string
        }
        Returns: undefined
      }
      check_in_to_party: {
        Args: { _code: string; _guest_id: string; _participant_id: string }
        Returns: Json
      }
      claim_guest_packs: {
        Args: { _guest_id: string; _participant_id: string }
        Returns: number
      }
      claim_guest_secrets: {
        Args: { _guest_id: string; _participant_id: string }
        Returns: number
      }
      claim_guest_social: {
        Args: { _guest_id: string; _participant_id: string }
        Returns: number
      }
      claim_guest_streak_milestones: {
        Args: { _guest_id: string; _participant_id: string }
        Returns: number
      }
      claim_streak_milestone: {
        Args: {
          _event_id?: string
          _guest_id: string
          _milestone: number
          _participant_id: string
        }
        Returns: Json
      }
      clear_auth_attempts: {
        Args: { _key: string; _kind: string }
        Returns: undefined
      }
      close_award_voting: {
        Args: { _categories: Json; _event_id: string }
        Returns: number
      }
      closed_sets: {
        Args: { _guest_id: string; _participant_id: string }
        Returns: string[]
      }
      community_request: {
        Args: {
          _account?: string
          _issued: string
          _me: string
          _request: Json
        }
        Returns: Json
      }
      create_manual_run: {
        Args: {
          _event_id: string
          _finished_at: string
          _participant_id: string
          _penalties: Json
          _penalty_ms: number
          _raw_time_ms: number
          _splits: Json
          _started_at: string
        }
        Returns: string
      }
      create_trade_offer: {
        Args: {
          _event_id: string
          _give: Json
          _proposer_id: string
          _recipient_id: string
          _want: Json
        }
        Returns: Json
      }
      dust_balance: { Args: { _participant_id: string }; Returns: number }
      dust_enabled: { Args: Record<PropertyKey, never>; Returns: boolean }
      grant_card_copy: {
        Args: {
          _edition?: string
          _event_id?: string
          _event_participant_id: string
          _participant_id: string
        }
        Returns: number
      }
      grant_card_copy_once: {
        Args: {
          _edition?: string
          _event_id?: string
          _event_participant_id: string
          _grant_key: string
          _participant_id: string
        }
        Returns: Json
      }
      grant_secret_card: {
        Args: {
          _event_id: string
          _participant_id: string
          _secret_card_id: string
        }
        Returns: Json
      }
      grant_secret_card_once: {
        Args: {
          _event_id: string
          _grant_key: string
          _participant_id: string
          _secret_card_id: string
        }
        Returns: Json
      }
      hold_film: { Args: { _art_path: string }; Returns: boolean }
      launch_cards_now: { Args: Record<PropertyKey, never>; Returns: Json }
      list_card_for_dust: {
        Args: {
          _card_copy_id: string
          _kind: string
          _participant_id: string
          _price: number
          _secret_pull_id: string
        }
        Returns: Json
      }
      merge_guest_into_collector: {
        Args: { _guest_id: string; _participant_id: string }
        Returns: undefined
      }
      merge_guest_into_guest: {
        Args: { _from_guest: string; _into_guest: string }
        Returns: undefined
      }
      merge_guest_packs: {
        Args: { _from_guest: string; _into_guest: string }
        Returns: number
      }
      merge_guest_pulls: {
        Args: { _from_guest: string; _into_guest: string }
        Returns: number
      }
      merge_guest_streak_milestones: {
        Args: { _from_guest: string; _into_guest: string }
        Returns: number
      }
      merge_guests_into_collector: {
        Args: { _guest_ids: string[]; _participant_id: string }
        Returns: undefined
      }
      mill_card_copy: {
        Args: { _card_copy_id: string; _participant_id: string }
        Returns: Json
      }
      mill_value: { Args: { _edition: string }; Returns: number }
      move_party_guest: {
        Args: {
          _from_guest: string
          _into_guest: string
          _participant_id: string
        }
        Returns: undefined
      }
      next_card_launch: { Args: Record<PropertyKey, never>; Returns: string }
      note_auth_attempt: {
        Args: {
          _key: string
          _kind: string
          _max: number
          _window_seconds: number
        }
        Returns: boolean
      }
      open_pack: {
        Args: { _event_id: string; _guest_id: string; _participant_id: string }
        Returns: Json
      }
      pack_held_for: {
        Args: { _closed: string[]; _day: string }
        Returns: string
      }
      pack_held_until: { Args: { _day: string }; Returns: string }
      pack_status: {
        Args: { _guest_id: string; _participant_id: string }
        Returns: Json
      }
      promote_best_secret_copy: {
        Args: {
          _guest_id: string
          _participant_id: string
          _secret_card_id: string
        }
        Returns: undefined
      }
      pull_bonus_secret_card: {
        Args: {
          _event_id: string
          _floor_tier?: string
          _guest_id: string
          _participant_id: string
        }
        Returns: Json
      }
      pull_change: {
        Args: {
          _action: string
          _me: string
          _receipts: string[]
          _value: boolean
        }
        Returns: boolean
      }
      pull_device: {
        Args: {
          p_action: string
          p_alias: string
          p_expiry: string
          p_installation: string
          p_participant: string
          p_subscription: string
        }
        Returns: Json
      }
      pull_dispatch: {
        Args: { p_action: string; p_lease: string; p_result: string }
        Returns: Json
      }
      pull_history: {
        Args: { _cursor: string; _head: string; _me: string; _one: string }
        Returns: Json
      }
      pull_link: {
        Args: {
          _approved: boolean
          _card: string
          _expected: string[]
          _ids: string[]
        }
        Returns: boolean
      }
      pull_subjects: { Args: Record<PropertyKey, never>; Returns: Json }
      pull_summary: { Args: { _me: string }; Returns: Json }
      record_card_pulls: {
        Args: {
          _editions?: string[]
          _event_participant_ids: string[]
          _participant_id: string
        }
        Returns: Json
      }
      record_draft_selection: {
        Args: {
          _draft_position: number
          _event_id: string
          _participant_id: string
        }
        Returns: number
      }
      record_pack_open: {
        Args: {
          _card_count?: number
          _event_id?: string
          _guest_id?: string
          _participant_id: string
        }
        Returns: number
      }
      reopen_award_voting: { Args: { _event_id: string }; Returns: undefined }
      reopen_trade_offer: {
        Args: { _actor_id: string; _offer_id: string; _within_seconds?: number }
        Returns: Json
      }
      reroll_copy_edition: {
        Args: {
          _card_copy_id: string
          _participant_id: string
          _request_id: string
        }
        Returns: Json
      }
      resolve_card_restore: {
        Args: {
          _event_id: string
          _event_participant_id: string
          _participant_id: string
          _restore: boolean
        }
        Returns: boolean
      }
      resync_card_pull: {
        Args: { _event_participant_id: string; _participant_id: string }
        Returns: undefined
      }
      resync_secret_ownership: {
        Args: { _participant_id: string; _secret_card_id: string }
        Returns: undefined
      }
      roll_card_edition: {
        Args: {
          _day: string
          _event_participant_id: string
          _participant_id: string
        }
        Returns: string
      }
      roll_secret_tier: { Args: Record<PropertyKey, never>; Returns: string }
      roll_secret_tier_at_least: { Args: { _floor: string }; Returns: string }
      secret_sell_value: { Args: { _tier: string }; Returns: number }
      secret_tier_rank: { Args: { _tier: string }; Returns: number }
      sell_copy_as_agreed: {
        Args: {
          _copy_id: string
          _finish: string
          _keeps: string[]
          _kind: string
          _participant_id: string
          _pays: number
        }
        Returns: Json
      }
      sell_secret_card: {
        Args: { _participant_id: string; _secret_pull_id: string }
        Returns: Json
      }
      set_card_launch: { Args: { _new_york_time: string }; Returns: Json }
      special_pack_for: {
        Args: { _closed: string[]; _day: string }
        Returns: {
          card_count: number
          day: string
          line: string
          line_for_others: string
          promised_count: number
          promised_set: string
          sets: string[]
          title: string
        }[]
      }
      streak_runs: {
        Args: { _guest_id: string; _participant_id: string }
        Returns: {
          ended_on: string
          len: number
          started_on: string
        }[]
      }
      swap_station_order: {
        Args: { _a: string; _b: string; _event_id: string }
        Returns: undefined
      }
      take_launch_card_back: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      trade_has_both_sides: { Args: { _offer_id: string }; Returns: boolean }
      trade_item_is_spare: {
        Args: {
          _card_copy_id: string
          _giver_id: string
          _kind: string
          _secret_pull_id: string
        }
        Returns: boolean
      }
      trade_leaves_a_copy: { Args: { _offer_id: string }; Returns: boolean }
      trade_summary: {
        Args: { _giver_side: string; _offer_id: string }
        Returns: Json
      }
      undo_last_draft_selection: {
        Args: { _event_id: string }
        Returns: string
      }
      update_run_result: {
        Args: {
          _event_id: string
          _penalties: Json
          _penalty_ms: number
          _raw_time_ms: number
          _run_id: string
          _splits: Json
        }
        Returns: undefined
      }
      wishlist_request: {
        Args: { _account: string; _issued: string; _me: string; _request: Json }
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
