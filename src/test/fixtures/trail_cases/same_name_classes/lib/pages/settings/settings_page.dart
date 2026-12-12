class SettingsPage extends StatelessWidget {
  const SettingsPage({super.key});
  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push('/home'), child: const Text('Home'));
}
