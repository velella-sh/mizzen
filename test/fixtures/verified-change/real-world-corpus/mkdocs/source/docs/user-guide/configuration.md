# Configuration

The `mkdocs.yml` file configures the whole site:

```yaml
site_name: My Docs
theme:
  name: material
```

!!! warning
    The configuration is loaded with `yaml.safe_load`, so a broken indentation fails the build.
