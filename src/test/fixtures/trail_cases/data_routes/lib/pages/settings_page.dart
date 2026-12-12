import '../models.dart';
import '../router.dart';

/// The objects are not written here: the page only knows the class of what it is handed.
class SettingsPage extends StatelessWidget {
  final List<SettingLink> links;

  const SettingsPage({super.key, required this.links});

  @override
  Widget build(BuildContext context) => Column(children: [
        for (final link in links) ListTile(onTap: () => context.push(link.target)),
      ]);
}

class MysteryPage extends StatelessWidget {
  const MysteryPage({super.key});

  @override
  Widget build(BuildContext context) => ListTile(onTap: () {
        // Nothing here says what `entry` is, and two classes of the project have a `path` that holds routes.
        final entry = registry.find(id);
        context.push(entry.path);
      });
}
