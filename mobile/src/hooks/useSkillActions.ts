import { useCallback, useState, type RefObject } from "react";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { Alert, Platform } from "react-native";

import type { SkillManagePayload } from "../protocol";
import type { RelayScope } from "../types/app";

const maxSkillArchiveBytes = 4 * 1024 * 1024;

type Args = {
  clientToken: string;
  manageSkill: (payload: SkillManagePayload) => boolean;
  relayScopeRef: RefObject<RelayScope>;
  setMessage: (message: string) => void;
};

export function useSkillActions({ clientToken, manageSkill, relayScopeRef, setMessage }: Args) {
  const [importing, setImporting] = useState(false);

  const importSkill = useCallback(async () => {
    if (importing) return;
    if (!clientToken) {
      setMessage("请先连接 Agent，再导入 Skill ZIP。");
      return;
    }
    const expected = { ...relayScopeRef.current };
    if (!expected.connectionID) {
      setMessage("当前未连接 Relay，请先连接后再导入。");
      return;
    }

    const continueImport = async () => {
      setImporting(true);
      setMessage("");
      try {
        const picked = await DocumentPicker.getDocumentAsync({
          copyToCacheDirectory: true,
          multiple: false,
          type: ["application/zip", "application/x-zip-compressed", ".zip"],
        });
        if (picked.canceled || !picked.assets?.[0]) return;
        const asset = picked.assets[0];
        const current = relayScopeRef.current;
        if (current.pairingID !== expected.pairingID || current.connectionID !== expected.connectionID) {
          setMessage("连接在选择文件期间发生变化，请重新导入。");
          return;
        }
        if (asset.name && !asset.name.toLowerCase().endsWith(".zip")) {
          setMessage("请选择 ZIP 格式的 Skill 包。");
          return;
        }
        if (typeof asset.size === "number" && asset.size > maxSkillArchiveBytes) {
          setMessage("Skill ZIP 不能超过 4 MiB。");
          return;
        }

        let bytes: Uint8Array;
        if (Platform.OS === "web") {
          if (asset.file) bytes = new Uint8Array(await asset.file.arrayBuffer());
          else bytes = new Uint8Array(await (await fetch(asset.uri)).arrayBuffer());
        } else {
          bytes = await new File(asset.uri).bytes();
        }
        if (bytes.length === 0 || bytes.length > maxSkillArchiveBytes) {
          setMessage(bytes.length === 0 ? "所选 ZIP 文件为空。" : "Skill ZIP 不能超过 4 MiB。");
          return;
        }
        const latest = relayScopeRef.current;
        if (latest.pairingID !== expected.pairingID || latest.connectionID !== expected.connectionID) {
          setMessage("连接在读取文件期间发生变化，请重新导入。");
          return;
        }
        if (!manageSkill({ action: "import", archive_base64: encodeBase64(bytes), overwrite: true })) {
          setMessage("未能发送导入请求，请检查 Agent 连接后重试。");
          return;
        }
        setMessage(`正在导入 ${asset.name || "Skill ZIP"}…`);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "读取 Skill ZIP 失败。");
      } finally {
        setImporting(false);
      }
    };

    const warning = "导入包内的 SKILL.md 会影响后续模型指令。请只导入你信任的来源；同名 Skill 会被替换。";
    if (Platform.OS === "web") {
      if (typeof window !== "undefined" && window.confirm(warning)) void continueImport();
      return;
    }
    Alert.alert("导入 Skill", warning, [
      { text: "取消", style: "cancel" },
      { text: "选择 ZIP", onPress: () => { void continueImport(); } },
    ]);
  }, [clientToken, importing, manageSkill, relayScopeRef, setMessage]);

  const deleteSkill = useCallback((path: string) => {
    if (!path) return;
    if (!manageSkill({ action: "delete", path })) {
      setMessage("未能发送删除请求，请检查 Agent 连接后重试。");
      return;
    }
    setMessage("正在删除 Skill…");
  }, [manageSkill, setMessage]);

  return { deleteSkill, importing, importSkill };
}

function encodeBase64(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const parts: string[] = [];
  const inputChunkSize = 24 * 1024;
  for (let start = 0; start < bytes.length; start += inputChunkSize) {
    const end = Math.min(start + inputChunkSize, bytes.length);
    const chars = new Uint16Array(Math.ceil((end - start) / 3) * 4);
    let outputIndex = 0;
    for (let index = start; index < end; index += 3) {
      const first = bytes[index];
      const second = index + 1 < end ? bytes[index + 1] : 0;
      const third = index + 2 < end ? bytes[index + 2] : 0;
      const triple = (first << 16) | (second << 8) | third;
      chars[outputIndex++] = alphabet.charCodeAt((triple >> 18) & 63);
      chars[outputIndex++] = alphabet.charCodeAt((triple >> 12) & 63);
      chars[outputIndex++] = index + 1 < end ? alphabet.charCodeAt((triple >> 6) & 63) : 61;
      chars[outputIndex++] = index + 2 < end ? alphabet.charCodeAt(triple & 63) : 61;
    }
    parts.push(String.fromCharCode(...chars));
  }
  return parts.join("");
}
