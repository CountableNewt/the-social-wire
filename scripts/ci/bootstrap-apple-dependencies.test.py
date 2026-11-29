import hashlib
import importlib.util
import io
from pathlib import Path
import tarfile
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location("bootstrap", Path(__file__).with_name("bootstrap-apple-dependencies.py"))
bootstrap = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bootstrap)


def archive(member_name="packages/swift/QuillKit/Package.swift", link=False):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w") as tar:
        info = tarfile.TarInfo(member_name)
        body = b"// test package\n"
        if link:
            info.type = tarfile.SYMTYPE
            info.linkname = "/private/secret"
        else:
            info.size = len(body)
        tar.addfile(info, None if link else io.BytesIO(body))
    return output.getvalue()


class DependencyBootstrapTests(unittest.TestCase):
    def install(self, data, destination):
        bootstrap.install_archive(data, destination, checksum=hashlib.sha256(data).hexdigest())

    def test_materializes_only_package_and_preserves_identical_rerun(self):
        with tempfile.TemporaryDirectory() as temp:
            destination = Path(temp) / "QuillKit"
            data = archive()
            self.install(data, destination)
            self.assertEqual((destination / "Package.swift").read_text(), "// test package\n")
            before = (destination / "Package.swift").stat().st_mtime_ns
            self.install(data, destination)
            self.assertEqual(before, (destination / "Package.swift").stat().st_mtime_ns)

    def test_integrity_failure_has_no_destination_writes(self):
        with tempfile.TemporaryDirectory() as temp:
            destination = Path(temp) / "QuillKit"
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                bootstrap.install_archive(archive(), destination, checksum="0" * 64)
            self.assertFalse(destination.exists())

    def test_local_changes_and_unmarked_directories_are_not_replaced(self):
        with tempfile.TemporaryDirectory() as temp:
            destination = Path(temp) / "QuillKit"
            self.install(archive(), destination)
            (destination / "Package.swift").write_text("local work")
            with self.assertRaisesRegex(ValueError, "local source edits"):
                self.install(archive(), destination)
            self.assertEqual((destination / "Package.swift").read_text(), "local work")

    def test_unmarked_directory_and_symlink_destination_are_preserved(self):
        with tempfile.TemporaryDirectory() as temp:
            destination = Path(temp) / "QuillKit"
            destination.mkdir()
            with self.assertRaisesRegex(ValueError, "not a generated snapshot"):
                self.install(archive(), destination)
            destination.rmdir()
            target = Path(temp) / "user-package"
            target.mkdir()
            destination.symlink_to(target)
            with self.assertRaisesRegex(ValueError, "symlink"):
                self.install(archive(), destination)
            self.assertTrue(destination.is_symlink())

    def test_unapproved_paths_and_links_fail(self):
        for name, link in [("../escape", False), ("apps/ios/Secret.swift", False), ("packages/swift/QuillKit/Package.swift", True)]:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as temp:
                with self.assertRaises(ValueError):
                    self.install(archive(name, link), Path(temp) / "QuillKit")


if __name__ == "__main__":
    unittest.main()
