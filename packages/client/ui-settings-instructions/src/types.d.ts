/**
 * Wire vocabulary of the `instructionFiles` Remote: the three instruction
 * files the Instructions settings page edits, their read view, and the write
 * outcome. Types only, so the browser half imports them without Host values.
 * @module @deepseek-ai/dsh-client-ui-settings-instructions/types
 */
/**
 * Which fixed instruction file a call addresses: `user` is `$DSH_HOME/AGENTS.md`,
 * `project` is `EVENDEEPER.md` and `local` is `EVENDEEPER.local.md` at the
 * Session's project root.
 */
export type InstructionFileKind = 'user' | 'project' | 'local';
/** One instruction file as the Host read it. */
export interface InstructionFileView {
    /** Which fixed file this is. */
    readonly kind: InstructionFileKind;
    /** Absolute Host path the file is read from and written to. */
    readonly absolutePath: string;
    /** Whether the file exists; a missing file reads as empty text and is created on save. */
    readonly exists: boolean;
    /** UTF-8 content; empty when the file is missing. */
    readonly text: string;
    /** Content digest the next write must name; empty when the file is missing. */
    readonly version: string;
}
/** Every instruction file available to one scope. */
export interface InstructionFilesView {
    /** The user file always; the project files only when a Session with a workspace was named. */
    readonly files: readonly InstructionFileView[];
}
/**
 * Outcome of one write: the written file, or a `conflict` when the file
 * changed since the caller read it, in which case nothing was written and
 * `file` is the current content.
 */
export type InstructionFileWriteResult = {
    readonly ok: true;
    readonly file: InstructionFileView;
} | {
    readonly ok: false;
    readonly reason: 'conflict';
    readonly file: InstructionFileView;
};
declare module '@deepseek-ai/dsh-typert-protocol' {
    interface RemoteErrorDetailsMap {
        /** The text exceeds the configured byte cap; nothing was written. */
        'instruction-file/too-large': {
            readonly limit: number;
        };
        /** A project file was addressed without a Session whose workspace the Host can resolve. */
        'instruction-file/no-project': Record<string, never>;
        /** The file on disk is not decodable UTF-8 text, so the page cannot edit it. */
        'instruction-file/not-text': Record<string, never>;
    }
}
//# sourceMappingURL=types.d.ts.map